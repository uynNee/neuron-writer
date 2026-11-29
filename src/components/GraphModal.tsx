import { useLanguage } from '../i18n/LanguageProvider';
import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { VaultGraphEdge, VaultGraphNode, VaultIndex } from '../types/vault';
import { buildVaultGraph } from '../core/vaultIndexer';

interface GraphModalProps {
  vaultIndex: VaultIndex;
  activeNoteId: string | null;
  onSelectNote: (noteId: string) => void;
  onClose: () => void;
}

const WIDTH = 760;
const HEIGHT = 480;

/**
 * Force-directed layout (Fruchterman–Reingold), computed once per graph. Starts from a
 * golden-angle spiral so the result is the same every time the map is opened.
 */
export function layoutGraph(
  nodes: VaultGraphNode[],
  edges: VaultGraphEdge[],
  width = WIDTH,
  height = HEIGHT
): Map<string, { x: number; y: number }> {
  const n = nodes.length;
  const pos = nodes.map((_, i) => {
    const r = 18 * Math.sqrt(i + 0.5);
    const a = i * 2.399963;
    return { x: width / 2 + r * Math.cos(a), y: height / 2 + r * Math.sin(a) };
  });
  if (n > 1) {
    const index = new Map(nodes.map((node, i) => [node.id, i]));
    const links = edges
      .map((e) => [index.get(e.source), index.get(e.target)] as const)
      .filter((pair): pair is readonly [number, number] => pair[0] !== undefined && pair[1] !== undefined);
    const k = Math.sqrt((width * height) / n) * 0.75;
    const iterations = n > 200 ? 120 : 260;
    for (let iter = 0; iter < iterations; iter++) {
      const temperature = (width / 8) * (1 - iter / iterations);
      const disp = pos.map(() => ({ x: 0, y: 0 }));
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          let dx = pos[i].x - pos[j].x;
          let dy = pos[i].y - pos[j].y;
          let d = Math.hypot(dx, dy);
          if (d < 0.01) {
            dx = 0.01 * (i - j);
            dy = 0.01;
            d = 0.02;
          }
          const f = (k * k) / d;
          disp[i].x += (dx / d) * f;
          disp[i].y += (dy / d) * f;
          disp[j].x -= (dx / d) * f;
          disp[j].y -= (dy / d) * f;
        }
      }
      for (const [a, b] of links) {
        const dx = pos[a].x - pos[b].x;
        const dy = pos[a].y - pos[b].y;
        const d = Math.max(0.01, Math.hypot(dx, dy));
        const f = (d * d) / k;
        disp[a].x -= (dx / d) * f;
        disp[a].y -= (dy / d) * f;
        disp[b].x += (dx / d) * f;
        disp[b].y += (dy / d) * f;
      }
      for (let i = 0; i < n; i++) {
        // Gentle pull to the centre keeps unlinked notes from drifting to the edges.
        disp[i].x += (width / 2 - pos[i].x) * 0.05;
        disp[i].y += (height / 2 - pos[i].y) * 0.05;
        const d = Math.max(0.01, Math.hypot(disp[i].x, disp[i].y));
        const step = Math.min(d, temperature);
        pos[i].x = Math.min(width - 50, Math.max(50, pos[i].x + (disp[i].x / d) * step));
        pos[i].y = Math.min(height - 30, Math.max(24, pos[i].y + (disp[i].y / d) * step));
      }
    }
  }
  return new Map(nodes.map((node, i) => [node.id, pos[i]]));
}

export function GraphModal({ vaultIndex, activeNoteId, onSelectNote, onClose }: GraphModalProps) {
  const { t } = useLanguage();
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // Escape closes the dialog, like the quick switcher.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const layout = useMemo(() => {
    const { nodes, edges } = buildVaultGraph(vaultIndex);
    const sorted = [...nodes].sort((a, b) => b.degree - a.degree || a.title.localeCompare(b.title));
    return { nodes: sorted, edges, positions: layoutGraph(sorted, edges) };
  }, [vaultIndex]);

  const connectedSet = useMemo(() => {
    if (!hoveredId) return null;
    const set = new Set<string>([hoveredId]);
    for (const e of layout.edges) {
      if (e.source === hoveredId) set.add(e.target);
      if (e.target === hoveredId) set.add(e.source);
    }
    return set;
  }, [hoveredId, layout.edges]);

  // With many notes, only label the well-connected ones (others show on hover or focus).
  const labelAll = layout.nodes.length <= 30;
  const labelThreshold = labelAll ? 0 : Math.max(2, layout.nodes[Math.min(20, layout.nodes.length - 1)]?.degree ?? 2);

  const open = (id: string) => {
    onSelectNote(id);
    onClose();
  };

  return (
    <div className="nw-modal-backdrop" onClick={onClose}>
      <div
        className="nw-modal nw-graph-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="graph-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nw-modal-header">
          <div>
            <h2 id="graph-modal-title">{t('links.graph')}</h2>
            <p className="nw-modal-subtitle">{t('links.graphHint')}</p>
          </div>
          <button
            type="button"
            className="nw-icon-btn"
            onClick={onClose}
            aria-label={t('common.close')}
            title={t('common.close')}
            autoFocus
          >
            <X size={16} />
          </button>
        </div>

        <div className="nw-graph-canvas-wrap">
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="nw-full-graph-svg" role="group" aria-label={t('links.graph')}>
            {layout.edges.map((edge, idx) => {
              const p1 = layout.positions.get(edge.source);
              const p2 = layout.positions.get(edge.target);
              if (!p1 || !p2) return null;
              const isDimmed = hoveredId !== null && edge.source !== hoveredId && edge.target !== hoveredId;
              return (
                <line
                  key={`${edge.source}-${edge.target}-${idx}`}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  className={`nw-full-edge ${isDimmed ? 'is-dimmed' : ''}`}
                />
              );
            })}

            {layout.nodes.map((node) => {
              const pos = layout.positions.get(node.id);
              if (!pos) return null;
              const radius = Math.min(16, 6 + node.degree * 1.6);
              const isActive = node.id === activeNoteId;
              const isDimmed = connectedSet !== null && !connectedSet.has(node.id);
              const showLabel =
                labelAll || node.degree >= labelThreshold || isActive || connectedSet?.has(node.id);
              const label =
                node.flow === 'ghost' ? t('links.createCard', { title: node.title }) : node.title;
              return (
                <g
                  key={node.id}
                  className={`nw-full-node-group ${isDimmed ? 'is-dimmed' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={label}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onFocus={() => setHoveredId(node.id)}
                  onBlur={() => setHoveredId(null)}
                  onClick={() => open(node.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      open(node.id);
                    }
                  }}
                >
                  <title>{label}</title>
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={radius}
                    className={`nw-full-node is-${node.flow} ${isActive ? 'is-active' : ''}`}
                  />
                  {showLabel && (
                    <text x={pos.x} y={pos.y + radius + 14} textAnchor="middle" className="nw-full-node-label">
                      {node.title.length > 24 ? `${node.title.slice(0, 22)}…` : node.title}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        <div className="nw-graph-legend">
          <span>
            <i className="nw-dot is-context" /> {t('flow.context')}
          </span>
          <span>
            <i className="nw-dot is-dialogue" /> {t('flow.dialogue')}
          </span>
          <span>
            <i className="nw-dot is-ghost" /> {t('links.missing')}
          </span>
        </div>
      </div>
    </div>
  );
}
