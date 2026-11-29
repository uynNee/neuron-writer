import { useEffect, useState } from 'react';
import { BookOpen, Check, ChevronRight, FileText, FolderOpen, MessageCircle } from 'lucide-react';
import type { WritingFlow } from '../types/vault';
import type { FolderSelectionResult } from '../storage/vaultStorage';
import { useLanguage } from '../i18n/LanguageProvider';
import { LanguagePicker } from './LanguagePicker';

interface WelcomeOnboardingProps {
  vaultPath: string;
  isDesktop: boolean;
  hasExistingNotes: boolean;
  onPickFolder: () => Promise<FolderSelectionResult | null>;
  onSetFolderPath: (customPath: string) => Promise<FolderSelectionResult>;
  onOpenQuickStart: () => Promise<void>;
  onStartBlank: (flow: WritingFlow) => void;
  onDismiss?: () => void;
}

export function WelcomeOnboarding({
  vaultPath,
  isDesktop,
  hasExistingNotes,
  onPickFolder,
  onSetFolderPath,
  onOpenQuickStart,
  onStartBlank,
  onDismiss
}: WelcomeOnboardingProps) {
  const { t } = useLanguage();
  const [draftPath, setDraftPath] = useState(vaultPath);
  const [status, setStatus] = useState<FolderSelectionResult | null>(null);
  const [savingPath, setSavingPath] = useState(false);
  const [guideStatus, setGuideStatus] = useState<'ready' | 'opening' | 'error'>('ready');
  const folderError = status && !status.ok;

  useEffect(() => {
    setDraftPath(vaultPath);
  }, [vaultPath]);

  const openQuickStart = async () => {
    setGuideStatus('opening');
    try {
      await onOpenQuickStart();
      setGuideStatus('ready');
    } catch {
      setGuideStatus('error');
    }
  };

  const isDirty = draftPath.trim() !== vaultPath.trim();
  const startsWithC = /^[cC]:[\\/]/.test(draftPath.trim());

  const applyPath = async (targetPath: string) => {
    setSavingPath(true);
    setStatus(null);
    try {
      setStatus(await onSetFolderPath(targetPath));
    } catch {
      setStatus({ ok: false, error: 'unavailable' });
    } finally {
      setSavingPath(false);
    }
  };

  return (
    <div className="nw-onboarding-wrap">
      <div className="nw-onboarding">
        <div className="nw-onboard-top">
          <h1 className="nw-onboard-title">{t('onboarding.title')}</h1>
          <div className="nw-onboard-language">
            <LanguagePicker />
          </div>
        </div>
        <p className="nw-onboard-intro">{t('onboarding.intro')}</p>

        <ul className="nw-onboard-options">
          {([
            { flow: 'context', Icon: FileText },
            { flow: 'dialogue', Icon: MessageCircle }
          ] as const).map(({ flow, Icon }) => (
            <li key={flow}>
              <button type="button" className="nw-onboard-option" onClick={() => onStartBlank(flow)}>
                <span className="nw-onboard-option-icon" aria-hidden="true">
                  <Icon size={18} />
                </span>
                <span className="nw-onboard-option-text">
                  <strong>{t(`create.${flow}`)}</strong>
                  <span>{t(`onboarding.${flow}`)}</span>
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className="nw-onboard-option"
              onClick={openQuickStart}
              disabled={guideStatus === 'opening'}
            >
              <span className="nw-onboard-option-icon" aria-hidden="true">
                <BookOpen size={18} />
              </span>
              <span className="nw-onboard-option-text">
                <strong>{t('onboarding.guide')}</strong>
                <span>{t('onboarding.guideHelp')}</span>
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </li>
        </ul>
        {guideStatus === 'error' && (
          <p role="status" className="nw-vault-feedback is-error">{t('onboarding.guideError')}</p>
        )}

        {isDesktop && (
          <form
            className="nw-onboard-vault"
            onSubmit={(e) => {
              e.preventDefault();
              void applyPath(draftPath);
            }}
          >
            <div className="nw-onboard-vault-header">
              <label htmlFor="vault-path-input" className="nw-onboard-vault-label">
                {t('onboarding.folder')}
              </label>
              {startsWithC && (
                <button
                  type="button"
                  className="nw-text-btn"
                  onClick={() => {
                    const switched = draftPath.trim().replace(/^[cC]:/, 'D:');
                    setDraftPath(switched);
                    void applyPath(switched);
                  }}
                  disabled={savingPath}
                >
                  {t('onboarding.useDriveD')}
                </button>
              )}
            </div>

            <div className="nw-onboard-vault-row">
              <input
                id="vault-path-input"
                type="text"
                className="nw-vault-path-input"
                value={draftPath}
                onChange={(e) => {
                  setDraftPath(e.target.value);
                  if (status) setStatus(null);
                }}
                placeholder={t('onboarding.folderExample')}
                aria-describedby={folderError ? 'vault-path-help vault-path-status' : 'vault-path-help'}
                aria-invalid={folderError && status.error !== 'notReady' ? true : undefined}
                spellCheck={false}
              />
              {isDirty && (
                <button type="submit" className="nw-btn-primary" disabled={savingPath}>
                  <Check size={13} aria-hidden="true" />{' '}
                  {t(savingPath ? 'onboarding.pickingFolder' : 'onboarding.applyFolder')}
                </button>
              )}
              <button
                type="button"
                className="nw-btn-ghost"
                disabled={savingPath}
                onClick={async () => {
                  setStatus(null);
                  const res = await onPickFolder();
                  if (res) setStatus(res);
                }}
              >
                <FolderOpen size={13} aria-hidden="true" /> {t('onboarding.browse')}
              </button>
            </div>

            <p id="vault-path-help" className="nw-vault-feedback">{t('onboarding.folderHelp')}</p>
            {status && (
              <p id="vault-path-status" role="status" className={`nw-vault-feedback is-${status.ok ? 'ok' : 'error'}`}>
                {status.ok ? t('onboarding.folderSet') : t(`folder.error.${status.error}`)}
              </p>
            )}
          </form>
        )}

        {hasExistingNotes && onDismiss && (
          <button type="button" className="nw-btn-ghost nw-onboard-back" onClick={onDismiss}>
            {t('onboarding.back')}
          </button>
        )}
      </div>
    </div>
  );
}
