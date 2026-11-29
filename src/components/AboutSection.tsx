import { useEffect, useState } from 'react';
import { Download, ExternalLink, FileText, RefreshCw } from 'lucide-react';
import licenseText from '../../LICENSE?raw';
import { useLanguage } from '../i18n/LanguageProvider';
import type { AppInfo, UpdateActionResult, UpdateCheckResult } from '../storage/vaultStorage';

interface AboutSectionProps {
  /** Writes pending edits; false when some could not be saved, so updating must wait. */
  onBeforeUpdate: () => Promise<boolean>;
}

type DownloadState =
  | { phase: 'idle' }
  | { phase: 'downloading'; received: number; total: number }
  | { phase: 'installing' }
  | { phase: 'failed'; error: Exclude<UpdateActionResult, { ok: true }>['error'] | 'unsaved' };

/**
 * Settings → About & updates: version, license, and a manual update check.
 * Offline-first: the network is only used after "Check for updates" is selected.
 */
export function AboutSection({ onBeforeUpdate }: AboutSectionProps) {
  const { t, locale } = useLanguage();
  const desktop = window.neuronDesktop;
  const [info, setInfo] = useState<AppInfo>({ version: __APP_VERSION__, installKind: 'dev' });
  const [showLicense, setShowLicense] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [download, setDownload] = useState<DownloadState>({ phase: 'idle' });

  useEffect(() => {
    if (!desktop?.getAppInfo) return;
    let alive = true;
    void desktop.getAppInfo().then((next) => alive && setInfo(next));
    return () => {
      alive = false;
    };
  }, [desktop]);

  useEffect(() => {
    if (!desktop?.onUpdateProgress) return;
    return desktop.onUpdateProgress(({ received, total }) =>
      setDownload((d) => (d.phase === 'downloading' ? { phase: 'downloading', received, total } : d))
    );
  }, [desktop]);

  const check = async () => {
    if (!desktop?.checkForUpdate) return;
    setChecking(true);
    setResult(null);
    setDownload({ phase: 'idle' });
    try {
      setResult(await desktop.checkForUpdate());
    } catch {
      setResult({ status: 'error', error: 'network' });
    } finally {
      setChecking(false);
    }
  };

  const updateNow = async () => {
    if (!desktop) return;
    setDownload({ phase: 'downloading', received: 0, total: 0 });
    if (!(await onBeforeUpdate())) {
      setDownload({ phase: 'failed', error: 'unsaved' });
      return;
    }
    const downloaded = await desktop.downloadUpdate().catch(() => ({ ok: false, error: 'network' }) as const);
    if (!downloaded.ok) {
      setDownload({ phase: 'failed', error: downloaded.error });
      return;
    }
    setDownload({ phase: 'installing' });
    const started = await desktop.installUpdate(locale).catch(() => ({ ok: false, error: 'launch' }) as const);
    if (!started.ok) setDownload({ phase: 'failed', error: started.error });
  };

  const busy = checking || download.phase === 'downloading' || download.phase === 'installing';
  const percent =
    download.phase === 'downloading' && download.total > 0
      ? Math.min(100, Math.floor((download.received / download.total) * 100))
      : null;
  const downloadError =
    download.phase !== 'failed'
      ? null
      : download.error === 'unsaved'
        ? t('about.saveFirst')
        : download.error === 'network' || download.error === 'checksum' || download.error === 'cancelled'
          ? t(`about.downloadError.${download.error}`)
          : t('about.downloadError.other');

  return (
    <section className="nw-setting-section nw-about">
      <h3>{t('about.section')}</h3>
      <div className="nw-about-name">
        <strong>Neuron Writer</strong>
        <span>{t('about.version', { version: info.version })}</span>
      </div>
      <p className="nw-setting-help">{t('about.copyright')}</p>

      <div className="nw-path-row">
        {desktop?.checkForUpdate && (
          <button type="button" className="nw-btn-ghost" onClick={() => void check()} disabled={busy}>
            <RefreshCw size={13} aria-hidden="true" className={checking ? 'nw-spin' : undefined} />{' '}
            {checking ? t('about.checking') : t('about.check')}
          </button>
        )}
        <button
          type="button"
          className="nw-btn-ghost"
          aria-expanded={showLicense}
          aria-controls="nw-license-text"
          onClick={() => setShowLicense((v) => !v)}
        >
          <FileText size={13} aria-hidden="true" /> {showLicense ? t('about.hideLicense') : t('about.showLicense')}
        </button>
      </div>
      {desktop?.checkForUpdate && !result && <p className="nw-setting-help">{t('about.offlineHelp')}</p>}

      <div role="status" aria-live="polite" className="nw-about-status">
        {result?.status === 'latest' && (
          <p className="nw-vault-feedback is-ok">{t('about.latest', { version: info.version })}</p>
        )}
        {result?.status === 'error' && (
          <p className="nw-vault-feedback is-error">{t(`about.error.${result.error}`)}</p>
        )}
        {result?.status === 'available' && (
          <p className="nw-vault-feedback is-ok">{t('about.available', { version: result.version })}</p>
        )}
      </div>

      {result?.status === 'available' && (
        <div className="nw-update-card">
          {result.notes && (
            <>
              <h4>{t('about.notes')}</h4>
              <div className="nw-update-notes" tabIndex={0}>
                {result.notes}
              </div>
            </>
          )}

          {download.phase === 'downloading' && (
            <div className="nw-update-progress-row">
              <div
                className="nw-update-progress"
                role="progressbar"
                aria-label={t('about.downloadingUnknown')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent ?? undefined}
              >
                <span style={{ width: `${percent ?? 0}%` }} />
              </div>
              <span className="nw-setting-help">
                {percent === null ? t('about.downloadingUnknown') : t('about.downloading', { percent })}
              </span>
              <button type="button" className="nw-btn-ghost" onClick={() => void desktop?.cancelUpdateDownload()}>
                {t('common.cancel')}
              </button>
            </div>
          )}
          {download.phase === 'installing' && <p className="nw-setting-help">{t('about.installing')}</p>}
          {downloadError && <p className="nw-vault-feedback is-error">{downloadError}</p>}
          {info.installKind === 'portable' && <p className="nw-setting-help">{t('about.portableHelp')}</p>}
          {info.installKind === 'installed' && !result.setup && (
            <p className="nw-setting-help">{t('about.noInstaller')}</p>
          )}

          <div className="nw-path-row">
            {info.installKind === 'installed' && result.setup && (
              <button type="button" className="nw-btn-primary" onClick={() => void updateNow()} disabled={busy}>
                <Download size={13} aria-hidden="true" /> {t('about.updateNow')}
              </button>
            )}
            {result.zip && (
              <button
                type="button"
                className={info.installKind === 'installed' ? 'nw-btn-ghost' : 'nw-btn-primary'}
                onClick={() => void desktop?.openReleasePage('zip')}
                disabled={download.phase === 'installing'}
              >
                <Download size={13} aria-hidden="true" /> {t('about.downloadZip')}
              </button>
            )}
            <button type="button" className="nw-btn-ghost" onClick={() => void desktop?.openReleasePage('page')}>
              <ExternalLink size={13} aria-hidden="true" /> {t('about.viewOnGitHub')}
            </button>
          </div>
        </div>
      )}

      {showLicense && (
        <pre id="nw-license-text" className="nw-license-text" tabIndex={0} aria-label={t('about.licenseLabel')}>
          {licenseText}
        </pre>
      )}
    </section>
  );
}
