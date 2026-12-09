/**
 * app.json stays the configuration; this only adds the ONE plugin that has to
 * be computed.
 *
 * Google Sign-In on iPhone returns to the app through a URL scheme that is the
 * iOS client id written backwards ("123-abc.apps.googleusercontent.com" →
 * "com.googleusercontent.apps.123-abc"). Typed by hand in two places, the two
 * would drift apart one day — and a missing scheme is not a failed sign-in, the
 * GoogleSignIn SDK raises an exception and the app CRASHES on the tap. So the
 * scheme is derived here from `extra.googleSignIn.iosClientId`, the same value
 * the app reads at runtime (src/auth/social.ts). Empty id = no plugin = no
 * Google button on iPhone.
 *
 * Android needs no plugin: Expo already wires google-services.json
 * (android.googleServicesFile), and Google identifies the app by its package
 * name + signing certificate, registered in Google Cloud.
 */
const GOOGLE_PLUGIN = "@react-native-google-signin/google-signin";

module.exports = ({ config }) => {
  const iosClientId = config.extra?.googleSignIn?.iosClientId?.trim() ?? "";
  const plugins = (config.plugins ?? []).filter(
    (p) => (Array.isArray(p) ? p[0] : p) !== GOOGLE_PLUGIN,
  );
  if (iosClientId) {
    const id = iosClientId.replace(/\.apps\.googleusercontent\.com$/, "");
    plugins.push([GOOGLE_PLUGIN, { iosUrlScheme: `com.googleusercontent.apps.${id}` }]);
  }
  return { ...config, plugins };
};
