const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// The ASL detector ships its TF.js weights (.bin) and WebView page (.html) as assets.
config.resolver.assetExts.push("bin", "html");

module.exports = config;
