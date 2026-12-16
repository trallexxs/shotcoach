/**
 * "Install app" — puts ShotCoach on the phone's home screen like a real app
 * (own icon, full screen, no browser bars). It's a Progressive Web App: no app
 * store needed.
 *
 *   Android / desktop Chrome: shows the browser's own install dialog.
 *   iPhone / iPad: browsers can't install by code, so we show the 3 taps
 *                  (Share → Add to Home Screen → Add).
 *   Already installed (opened from the home screen): the button is hidden.
 */

const $ = (id) => document.getElementById(id);

const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/i.test(navigator.userAgent);
const isInstalled = () =>
  window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;

let deferredPrompt = null;

export function initInstall() {
  const button = $("btn-install");
  const sheet = $("install-sheet");
  const iosSteps = $("install-ios");
  const androidSteps = $("install-android");

  const refresh = () => {
    // Show the button where we can actually help.
    button.hidden = isInstalled() || !(deferredPrompt || isIOS() || isAndroid());
  };

  // Offline support + required for installing on Android.
  if ("serviceWorker" in navigator && window.isSecureContext) {
    const register = () =>
      navigator.serviceWorker.register("/sw.js").catch((error) => console.warn("[shotcoach] sw", error));
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault(); // we show our own button instead of the mini-bar
    deferredPrompt = event;
    refresh();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    sheet.hidden = true;
    refresh();
  });

  button.addEventListener("click", async () => {
    if (deferredPrompt) {
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      promptEvent.prompt();
      try {
        await promptEvent.userChoice;
      } catch {
        /* ignore */
      }
      refresh();
      return;
    }
    // No install dialog available: show the manual steps for this phone.
    iosSteps.hidden = !isIOS();
    androidSteps.hidden = isIOS();
    sheet.hidden = false;
  });

  $("btn-install-close").addEventListener("click", () => {
    sheet.hidden = true;
  });
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) sheet.hidden = true;
  });

  refresh();
}
