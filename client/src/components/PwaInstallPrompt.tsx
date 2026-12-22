import { useState, useEffect } from 'react';
import { Download, X, Share, PlusSquare, CheckCircle2, Smartphone } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_STORAGE_KEY = 'inaaya_erp_pwa_install_dismissed_v1';
const MANUAL_OPEN_EVENT = 'inaaya-erp-open-install-prompt';

/**
 * Checks whether the app is already running as an installed standalone PWA.
 */
function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const displayModeStandalone = window.matchMedia?.('(display-mode: standalone)').matches;
  const iosStandalone = Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  return displayModeStandalone || iosStandalone;
}

/**
 * Detects iOS Safari where beforeinstallprompt is not supported.
 */
function isIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isWebKit = /WebKit/i.test(ua);
  const isCriOSOrFxiOS = /CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  return isIos && isWebKit && !isCriOSOrFxiOS;
}

/**
 * Allows any UI button (e.g. sidebar "Install App") to re-open the install prompt manually.
 */
export function triggerPwaInstallPrompt(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MANUAL_OPEN_EVENT));
  }
}

export default function PwaInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [manualFallbackMessage, setManualFallbackMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isStandaloneMode()) {
      setInstalled(true);
      return;
    }

    const iosDetected = isIosSafari();
    setIsIos(iosDetected);

    const dismissed = localStorage.getItem(DISMISS_STORAGE_KEY) === 'true';

    // Capture native beforeinstallprompt on Android / Chrome / Edge / Desktop
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setManualFallbackMessage(null);
      if (!dismissed && !isStandaloneMode()) {
        setIsOpen(true);
      }
    };

    // Only confirm installation when the browser actually fires appinstalled
    const handleAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
      setIsOpen(false);
      localStorage.removeItem(DISMISS_STORAGE_KEY);
    };

    // Manual trigger from "Install App" button in navigation
    const handleManualOpen = () => {
      if (isStandaloneMode()) {
        setManualFallbackMessage('Inaaya ERP is already installed on this device.');
        setIsOpen(true);
        return;
      }
      setManualFallbackMessage(null);
      setIsOpen(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener(MANUAL_OPEN_EVENT, handleManualOpen);

    // Show iOS Safari instructions once if not dismissed
    let iosTimer: number | undefined;
    if (iosDetected && !dismissed) {
      iosTimer = window.setTimeout(() => {
        if (!isStandaloneMode()) setIsOpen(true);
      }, 1500);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener(MANUAL_OPEN_EVENT, handleManualOpen);
      if (iosTimer) window.clearTimeout(iosTimer);
    };
  }, []);

  const handleDismiss = () => {
    localStorage.setItem(DISMISS_STORAGE_KEY, 'true');
    setIsOpen(false);
    setManualFallbackMessage(null);
  };

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          // Wait for browser 'appinstalled' event to confirm real installation
          setDeferredPrompt(null);
          setIsOpen(false);
        } else {
          // User dismissed native prompt — remember dismissal
          localStorage.setItem(DISMISS_STORAGE_KEY, 'true');
          setIsOpen(false);
        }
      } catch {
        setIsOpen(false);
      }
      return;
    }

    if (!isIos) {
      setManualFallbackMessage(
        'To install Inaaya ERP, open your browser menu (⋮) and choose "Install app" or "Add to Home screen".'
      );
    }
  };

  if (!isOpen || (installed && !manualFallbackMessage)) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-3 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-title"
    >
      <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-primary-light overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200">
        {/* Top Accent */}
        <div className="h-1.5 bg-gradient-to-r from-primary-dark via-primary to-primary-dark" />

        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <img
                src="/pwa-192x192.png"
                alt="Inaaya ERP"
                className="w-12 h-12 rounded-xl border border-primary-light object-contain bg-background shadow-sm shrink-0"
              />
              <div>
                <h3 id="pwa-install-title" className="font-bold text-gray-900 text-base leading-tight">
                  Install Inaaya ERP
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">Fast, full-screen retail billing app</p>
              </div>
            </div>
            <button
              onClick={handleDismiss}
              aria-label="Close install prompt"
              className="p-1 text-gray-400 hover:bg-gray-100 rounded-lg"
            >
              <X size={18} />
            </button>
          </div>

          <p className="text-sm text-gray-700 leading-relaxed">
            Would you like to install <strong>Inaaya ERP</strong> on your device?
          </p>

          {installed && manualFallbackMessage ? (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 size={16} className="shrink-0" />
              <span>{manualFallbackMessage}</span>
            </div>
          ) : isIos ? (
            <div className="p-3 bg-primary-light/60 border border-primary/15 rounded-xl text-xs text-gray-800 space-y-2">
              <div className="font-bold text-primary flex items-center gap-1.5">
                <Smartphone size={14} />
                <span>Install on iPhone / iPad (Safari):</span>
              </div>
              <ol className="space-y-1.5 pl-1">
                <li className="flex items-center gap-2">
                  <Share size={14} className="text-primary shrink-0" />
                  <span>1. Tap the <strong>Share</strong> button in Safari.</span>
                </li>
                <li className="flex items-center gap-2">
                  <PlusSquare size={14} className="text-primary shrink-0" />
                  <span>2. Scroll and tap <strong>Add to Home Screen</strong>.</span>
                </li>
              </ol>
            </div>
          ) : manualFallbackMessage ? (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
              {manualFallbackMessage}
            </div>
          ) : null}

          <div className="flex items-center gap-2 pt-1">
            {!isIos && !installed && deferredPrompt && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="flex-1 py-2.5 px-4 bg-primary hover:bg-primary-dark text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition min-h-touch"
              >
                <Download size={16} />
                <span>Install App</span>
              </button>
            )}
            {!isIos && !installed && !deferredPrompt && !manualFallbackMessage && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="flex-1 py-2.5 px-4 bg-primary hover:bg-primary-dark text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition min-h-touch"
              >
                <Download size={16} />
                <span>Install App</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDismiss}
              className={`${
                isIos || installed ? 'w-full' : 'flex-1'
              } py-2.5 px-4 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-sm font-semibold transition min-h-touch`}
            >
              {installed ? 'Close' : 'Maybe Later'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
