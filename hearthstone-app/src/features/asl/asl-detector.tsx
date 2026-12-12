import { Asset } from "expo-asset";
import { File } from "expo-file-system";
import * as Speech from "expo-speech";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, PermissionsAndroid, Platform, StyleSheet, Text, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

const modelManifest = require("../../../assets/asl/model.json");
const PAGE_ASSET = require("./detector.html");
const WEIGHTS_ASSET = require("../../../assets/asl/group1-shard1of1.bin");

// getUserMedia needs a secure context, so give the inline page an https origin.
const PAGE_ORIGIN = "https://hearthstone.app";

type Bundle = { html: string; weightsB64: string };

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const CHUNK = 0x8000;
  let bin = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

async function ensureCameraPermission() {
  if (Platform.OS !== "android") return;
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
  if (result !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error("Camera permission was denied. Enable it in Settings and reopen this screen.");
  }
}

async function loadBundle(): Promise<Bundle> {
  await ensureCameraPermission();
  const [page, weights] = await Asset.loadAsync([PAGE_ASSET, WEIGHTS_ASSET]);
  const html = await new File(page.localUri ?? page.uri).text();
  const weightsB64 = toBase64(await new File(weights.localUri ?? weights.uri).arrayBuffer());
  return { html, weightsB64 };
}

export function AslDetector() {
  const webRef = useRef<WebView>(null);
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadBundle().then(setBundle, (e) => setError(String(e?.message ?? e)));
    return () => {
      Speech.stop();
    };
  }, []);

  const sendModel = useCallback(() => {
    if (!bundle) return;
    webRef.current?.injectJavaScript(
      `window.__loadModel(${JSON.stringify(modelManifest)}, ${JSON.stringify(bundle.weightsB64)}); true;`,
    );
  }, [bundle]);

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let msg: { type: string; text?: string; message?: string };
      try {
        msg = JSON.parse(e.nativeEvent.data);
      } catch {
        return;
      }
      if (msg.type === "page-loaded") sendModel();
      else if (msg.type === "speak" && msg.text) {
        Speech.stop();
        Speech.speak(msg.text, { language: "en-US" });
      }
    },
    [sendModel],
  );

  if (Platform.OS === "web") {
    return <Centered text="The sign detector needs the native iOS/Android app." />;
  }
  if (error) return <Centered text={`Couldn't start the detector: ${error}`} />;
  if (!bundle) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color="#4da3ff" />
      </View>
    );
  }

  return (
    <WebView
      ref={webRef}
      style={styles.web}
      originWhitelist={["*"]}
      source={{ html: bundle.html, baseUrl: PAGE_ORIGIN }}
      onMessage={onMessage}
      javaScriptEnabled
      webviewDebuggingEnabled={__DEV__}
      domStorageEnabled
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      mediaCapturePermissionGrantType="grant"
      bounces={false}
      overScrollMode="never"
      scrollEnabled={false}
      setSupportMultipleWindows={false}
      allowsLinkPreview={false}
      onError={(ev) => setError(ev.nativeEvent.description)}
    />
  );
}

function Centered({ text }: { text: string }) {
  return (
    <View style={styles.center}>
      <Text style={styles.msg}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  web: { flex: 1, backgroundColor: "#0d1017" },
  center: { flex: 1, backgroundColor: "#0d1017", alignItems: "center", justifyContent: "center", padding: 32 },
  msg: { color: "#7d8fa9", fontSize: 14, textAlign: "center", lineHeight: 20 },
});
