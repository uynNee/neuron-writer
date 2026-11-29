import { useEffect, useRef } from 'react';
import { FileText, MessageCircle, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageProvider';
import type { WritingFlow } from '../types/vault';

export interface TabInfo {
  id: string;
  title: string;
  flow: WritingFlow;
}

interface TabBarProps {
  tabs: TabInfo[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}

/**
 * Open notes as browser-like tabs. Arrow keys move between tabs, Delete closes one,
 * a middle click closes one, Ctrl+W closes the current tab (handled by the app).
 */
export function TabBar({ tabs, activeId, onSelect, onClose }: TabBarProps) {
  const { t } = useLanguage();
  const listRef = useRef<HTMLDivElement | null>(null);

  // Keep the active tab in view when tabs overflow.
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId, tabs.length]);

  const focusTab = (index: number) => {
    const tab = tabs[(index + tabs.length) % tabs.length];
    if (!tab) return;
    onSelect(tab.id);
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(tab.id)}"]`)?.focus()
    );
  };

  if (tabs.length === 0) return <div className="nw-tabbar is-empty" />;

  return (
    <div className="nw-tabbar" role="tablist" aria-label={t('tabs.label')} ref={listRef}>
      {tabs.map((tab, index) => {
        const isActive = tab.id === activeId;
        return (
          <div key={tab.id} className={`nw-tab ${isActive ? 'is-active' : ''}`}>
            <button
              type="button"
              role="tab"
              data-tab-id={tab.id}
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              className="nw-tab-main"
              title={tab.title}
              onClick={() => onSelect(tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClose(tab.id);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') focusTab(index + 1);
                else if (e.key === 'ArrowLeft') focusTab(index - 1);
                else if (e.key === 'Home') focusTab(0);
                else if (e.key === 'End') focusTab(tabs.length - 1);
                else if (e.key === 'Delete') onClose(tab.id);
                else return;
                e.preventDefault();
              }}
            >
              <span className="nw-tab-icon" aria-hidden="true">
                {tab.flow === 'dialogue' ? <MessageCircle size={13} /> : <FileText size={13} />}
              </span>
              <span className="nw-tab-title">{tab.title}</span>
            </button>
            <button
              type="button"
              className="nw-tab-close"
              tabIndex={-1}
              aria-label={t('tabs.close', { title: tab.title })}
              title={t('tabs.closeHint')}
              onClick={() => onClose(tab.id)}
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
