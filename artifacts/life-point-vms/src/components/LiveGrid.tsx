import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Camera as CameraIcon, Expand, Grip, Maximize2, Minimize2, MoveDiagonal2, Pause, Play, Radio, Trash2, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import type { Branch, Camera } from '@/lib/roster';
import CameraStream from '@/components/CameraStream';
import { PtzPanel } from '@/components/PtzPanel';

type Props = { cameras: Camera[]; branches: Branch[]; onSelect: (camera: Camera) => void; selectedId?: string; loading?: boolean; operatorKey: string };
type TileSize = { columns: number; rows: number };
type GridMetrics = { columns: number; rows: number; columnStep: number; rowStep: number };
type VideoResolution = { width: number; height: number };
const getResolutionLabel = (resolution?: VideoResolution) => {
  if (!resolution) return null;
  if (resolution.width >= 3840 || resolution.height >= 2160) return '4K';
  if (resolution.width >= 2000 || (resolution.width >= 1600 && resolution.height >= 1200)) return '2K';
  if (resolution.width >= 1920 || resolution.height >= 1080) return '1080p';
  if (resolution.width >= 1280 || resolution.height >= 720) return '720p';
  return 'SD';
};
const hoverPanelsMedia = '(hover: hover) and (pointer: fine) and (min-width: 761px)';
const supportsHoverPanels = () =>
  typeof window !== 'undefined' && window.matchMedia(hoverPanelsMedia).matches;
const readCameraIdSet = (key: string) => {
  if (typeof window === 'undefined') return new Set<string>();
  try {
    const stored = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return new Set<string>(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set<string>();
  }
};
const readCameraIdList = (key: string) => {
  if (typeof window === 'undefined') return [] as string[];
  try {
    const stored = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [] as string[];
  }
};
const readTileSizeMap = (key: string, legacyLargeKey: string): Record<string, TileSize> => {
  if (typeof window === 'undefined') return {};
  try {
    const stored = JSON.parse(window.localStorage.getItem(key) ?? 'null');
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      return Object.fromEntries(Object.entries(stored).flatMap(([cameraId, size]) => {
        if (!size || typeof size !== 'object') return [];
        const value = size as Partial<TileSize>;
        if (!Number.isInteger(value.columns) || !Number.isInteger(value.rows)) return [];
        return [[cameraId, {
          columns: Math.max(1, Math.min(8, value.columns as number)),
          rows: Math.max(1, Math.min(8, value.rows as number)),
        }]];
      }));
    }
  } catch {
    // Migrate older saved 2x2 size preferences below.
  }
  return Object.fromEntries([...readCameraIdSet(legacyLargeKey)].map(cameraId => [cameraId, { columns: 2, rows: 2 }]));
};

const getInitialLayout = () => {
  if (typeof window === 'undefined') return '4x5';
  return window.matchMedia('(max-width: 1200px)').matches ? '2x2' : '4x5';
};

export function LiveGrid({ cameras, branches, onSelect, selectedId, loading = false, operatorKey }: Props) {
  const layoutStorageKey = `life-point-vms:live-grid:${encodeURIComponent(operatorKey)}`;
  const [layout, setLayout] = useState(getInitialLayout);
  const [autoHidePanels, setAutoHidePanels] = useState(supportsHoverPanels);
  const [treeOpen, setTreeOpen] = useState(() => !supportsHoverPanels());
  const [ptzOpen, setPtzOpen] = useState(() => !supportsHoverPanels());
  const [search, setSearch] = useState('');
  const [tour, setTour] = useState(false);
  const restoreLayout = useRef(layout);
  const lastRegularLayout = useRef(layout);
  const focusedLayout = useRef<{ cameraId: string; previousLayout: string } | null>(null);
  const [streaming, setStreaming] = useState(true);
  const [unmutedCameraIds, setUnmutedCameraIds] = useState<Set<string>>(() => new Set());
  const [hiddenCameraIds, setHiddenCameraIds] = useState<Set<string>>(() => readCameraIdSet(`${layoutStorageKey}:hidden`));
  const [addedCameraIds, setAddedCameraIds] = useState<Set<string>>(() => readCameraIdSet(`${layoutStorageKey}:added`));
  const [tileSizes, setTileSizes] = useState<Record<string, TileSize>>(() => readTileSizeMap(`${layoutStorageKey}:sizes`, `${layoutStorageKey}:large`));
  const [cameraOrderIds, setCameraOrderIds] = useState<string[]>(() => readCameraIdList(`${layoutStorageKey}:order`));
  const [draggingCameraId, setDraggingCameraId] = useState<string | null>(null);
  const [dropTargetCameraId, setDropTargetCameraId] = useState<string | null>(null);
  const [resizingCameraId, setResizingCameraId] = useState<string | null>(null);
  const [resizePreview, setResizePreview] = useState<TileSize | null>(null);
  const tileDragRef = useRef<{
    cameraId: string;
    pointerId: number;
    startX: number;
    startY: number;
    active: boolean;
    targetCameraId: string | null;
  } | null>(null);
  const tileResizeRef = useRef<{
    cameraId: string;
    pointerId: number;
    startX: number;
    startY: number;
    startSize: TileSize;
    nextSize: TileSize;
    columnStep: number;
    rowStep: number;
  } | null>(null);
  const [full, setFull] = useState(false);
  const [fullscreenTile, setFullscreenTile] = useState<string | null>(null);
  const [fullscreenError, setFullscreenError] = useState('');
  const [focusedCameraId, setFocusedCameraId] = useState<string | null>(null);
  const [qualityOverrides, setQualityOverrides] = useState<Record<string, boolean>>({});
  const liveCenterRef = useRef<HTMLElement | null>(null);
  const gridWellRef = useRef<HTMLDivElement | null>(null);
  const [streamStates, setStreamStates] = useState<Record<string, string>>({});
  const [visibleTileIds, setVisibleTileIds] = useState<Set<string>>(() => new Set());
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' || document.visibilityState === 'visible',
  );
  const [videoResolutions, setVideoResolutions] = useState<Record<string, VideoResolution>>({});
  const visibilityTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    try {
      window.localStorage.setItem(`${layoutStorageKey}:hidden`, JSON.stringify([...hiddenCameraIds]));
      window.localStorage.setItem(`${layoutStorageKey}:added`, JSON.stringify([...addedCameraIds]));
      window.localStorage.setItem(`${layoutStorageKey}:sizes`, JSON.stringify(tileSizes));
      window.localStorage.setItem(`${layoutStorageKey}:order`, JSON.stringify(cameraOrderIds));
    } catch (error) {
      console.warn('Could not save this operator’s live grid preferences.', error);
    }
  }, [layoutStorageKey, hiddenCameraIds, addedCameraIds, tileSizes, cameraOrderIds]);
  useEffect(() => {
    const media = window.matchMedia(hoverPanelsMedia);
    const syncPanelsToInputMode = () => {
      setAutoHidePanels(media.matches);
      setTreeOpen(!media.matches);
      setPtzOpen(!media.matches);
    };
    media.addEventListener('change', syncPanelsToInputMode);
    return () => media.removeEventListener('change', syncPanelsToInputMode);
  }, []);
  useEffect(() => {
    const updatePageVisibility = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', updatePageVisibility);
    updatePageVisibility();
    return () => document.removeEventListener('visibilitychange', updatePageVisibility);
  }, []);
  const visible = useMemo(() => cameras.filter(c => `${c.code} ${c.name} ${branches.find(b => b.id === c.branch_id)?.code}`.toLowerCase().includes(search.toLowerCase())), [cameras, branches, search]);
  const orderedVisible = useMemo(() => {
    const positions = new Map(cameraOrderIds.map((cameraId, index) => [cameraId, index]));
    return [...visible].sort((left, right) => {
      const leftPosition = positions.get(left.id);
      const rightPosition = positions.get(right.id);
      if (leftPosition === undefined) return rightPosition === undefined ? 0 : 1;
      if (rightPosition === undefined) return -1;
      return leftPosition - rightPosition;
    });
  }, [visible, cameraOrderIds]);
  const gridColumns = Number(layout[0]);
  const gridRows = layout === '4x5' ? 5 : gridColumns;
  const visibleSlots = gridColumns * gridRows;
  const [gridMetrics, setGridMetrics] = useState<GridMetrics>(() => ({
    columns: gridColumns,
    rows: gridRows,
    columnStep: 160,
    rowStep: 160,
  }));
  useEffect(() => {
    const grid = gridWellRef.current;
    if (!grid) return;
    const measureGrid = () => {
      const style = window.getComputedStyle(grid);
      const columnTracks = style.gridTemplateColumns === 'none'
        ? []
        : style.gridTemplateColumns.trim().split(/\s+/);
      const rowTracks = style.gridTemplateRows === 'none'
        ? []
        : style.gridTemplateRows.trim().split(/\s+/);
      const autoRowPixels = Number(style.gridAutoRows.match(/(\d+(?:\.\d+)?)px/)?.[1]);
      const columns = Math.max(1, columnTracks.length || gridColumns);
      const rows = Math.max(1, rowTracks.length || gridRows);
      const columnStep = (Number.parseFloat(columnTracks[0]) || grid.clientWidth / columns) + (Number.parseFloat(style.columnGap) || 0);
      const rowStep = (Number.parseFloat(rowTracks[0]) || autoRowPixels || grid.clientHeight / rows) + (Number.parseFloat(style.rowGap) || 0);
      setGridMetrics(previous =>
        previous.columns === columns && previous.rows === rows
          && Math.abs(previous.columnStep - columnStep) < 1
          && Math.abs(previous.rowStep - rowStep) < 1
          ? previous
          : { columns, rows, columnStep, rowStep },
      );
    };
    measureGrid();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measureGrid);
    observer?.observe(grid);
    window.addEventListener('resize', measureGrid);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measureGrid);
    };
  }, [gridColumns, gridRows]);
  const availableForView = useMemo(
    () => orderedVisible.filter(camera => !hiddenCameraIds.has(camera.id)),
    [orderedVisible, hiddenCameraIds],
  );
  const baseGridCameras = availableForView.slice(0, visibleSlots);
  const baseGridIds = new Set(baseGridCameras.map(camera => camera.id));
  const addedGridCameras = availableForView.filter(camera => addedCameraIds.has(camera.id) && !baseGridIds.has(camera.id));
  const gridCameras = [...baseGridCameras, ...addedGridCameras].slice(0, visibleSlots);
  const tourCamera = availableForView.find(camera => camera.id === selectedId) ?? availableForView[0];
  const shown = tour
    ? tourCamera ? [tourCamera] : []
    : gridCameras;
  const shownCameraKey = shown.map(camera => camera.id).join('|');
  useEffect(() => {
    const grid = gridWellRef.current;
    const cameraIds = shownCameraKey ? shownCameraKey.split('|') : [];
    const shownIds = new Set(cameraIds);
    setVisibleTileIds(current => new Set([...current].filter(id => shownIds.has(id))));
    if (!grid) return;

    if (typeof IntersectionObserver === 'undefined') {
      setVisibleTileIds(new Set(cameraIds));
      return;
    }

    const gridStyle = window.getComputedStyle(grid);
    const gridOwnsScroll = /(auto|scroll)/.test(`${gridStyle.overflow} ${gridStyle.overflowY}`);
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const cameraId = (entry.target as HTMLElement).dataset.cameraId;
        if (!cameraId) continue;
        const pendingTimer = visibilityTimers.current.get(cameraId);
        if (entry.isIntersecting && entry.intersectionRatio >= 0.01) {
          if (pendingTimer) {
            clearTimeout(pendingTimer);
            visibilityTimers.current.delete(cameraId);
          }
          setVisibleTileIds(current => current.has(cameraId)
            ? current
            : new Set(current).add(cameraId));
        } else if (!pendingTimer) {
          const timer = setTimeout(() => {
            visibilityTimers.current.delete(cameraId);
            setVisibleTileIds(current => {
              if (!current.has(cameraId)) return current;
              const next = new Set(current);
              next.delete(cameraId);
              return next;
            });
          }, 400);
          visibilityTimers.current.set(cameraId, timer);
        }
      }
    }, { root: gridOwnsScroll ? grid : null, threshold: 0.01 });

    grid.querySelectorAll<HTMLElement>('.camera-tile[data-camera-id]').forEach(tile => observer.observe(tile));
    return () => {
      observer.disconnect();
      visibilityTimers.current.forEach(timer => clearTimeout(timer));
      visibilityTimers.current.clear();
    };
  }, [shownCameraKey]);
  const isTileInViewport = (cameraId: string) =>
    visibleTileIds.has(cameraId) || fullscreenTile === cameraId;
  const isTileStreamActive = (cameraId: string) =>
    streaming && pageVisible && isTileInViewport(cameraId);
  useEffect(() => {
    const shownIds = new Set(shownCameraKey ? shownCameraKey.split('|') : []);
    setStreamStates(current => {
      const inactiveIds = Object.keys(current).filter(cameraId =>
        !streaming ||
        !pageVisible ||
        !shownIds.has(cameraId) ||
        !(visibleTileIds.has(cameraId) || fullscreenTile === cameraId),
      );
      if (!inactiveIds.length) return current;
      const next = { ...current };
      inactiveIds.forEach(cameraId => delete next[cameraId]);
      return next;
    });
  }, [shownCameraKey, streaming, pageVisible, visibleTileIds, fullscreenTile]);
  const liveCount = streaming && pageVisible
    ? shown.filter(camera => isTileInViewport(camera.id) && streamStates[camera.id] === 'live').length
    : 0;
  const updateVideoResolution = useCallback((cameraId: string, resolution: VideoResolution | null) => {
    setVideoResolutions(current => {
      const previous = current[cameraId];
      if (!resolution) {
        if (!previous) return current;
        const next = { ...current };
        delete next[cameraId];
        return next;
      }
      if (previous?.width === resolution.width && previous.height === resolution.height) return current;
      return { ...current, [cameraId]: resolution };
    });
  }, []);
  const selectTreeCamera = (camera: Camera) => {
    if (hiddenCameraIds.has(camera.id)) {
      setHiddenCameraIds(current => {
        const next = new Set(current);
        next.delete(camera.id);
        return next;
      });
    } else if (!shown.some(item => item.id === camera.id) && shown.length < visibleSlots) {
      setAddedCameraIds(current => new Set(current).add(camera.id));
    }
    onSelect(camera);
  };
  const hideCamera = (camera: Camera) => {
    setHiddenCameraIds(current => new Set(current).add(camera.id));
    setAddedCameraIds(current => {
      const next = new Set(current);
      next.delete(camera.id);
      return next;
    });
    if (selectedId === camera.id) {
      const nextCamera = shown.find(item => item.id !== camera.id);
      if (nextCamera) onSelect(nextCamera);
    }
  };
  const toggleTileSize = (cameraId: string) => {
    const current = tileSizes[cameraId] ?? { columns: 1, rows: 1 };
    const isExpanded = current.columns > 1 || current.rows > 1;
    setTileSizes(existing => ({
      ...existing,
      [cameraId]: isExpanded
        ? { columns: 1, rows: 1 }
        : { columns: Math.min(2, gridMetrics.columns), rows: Math.min(2, gridMetrics.rows) },
    }));
  };
  const startTileResize = (cameraId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const current = tileSizes[cameraId] ?? { columns: 1, rows: 1 };
    const startSize = {
      columns: Math.min(current.columns, gridMetrics.columns),
      rows: Math.min(current.rows, gridMetrics.rows),
    };
    tileResizeRef.current = {
      cameraId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startSize,
      nextSize: startSize,
      columnStep: Math.max(1, gridMetrics.columnStep),
      rowStep: Math.max(1, gridMetrics.rowStep),
    };
    setResizingCameraId(cameraId);
    setResizePreview(startSize);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveTileResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const resize = tileResizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    const nextSize = {
      columns: Math.max(1, Math.min(gridMetrics.columns, resize.startSize.columns + Math.round((event.clientX - resize.startX) / resize.columnStep))),
      rows: Math.max(1, Math.min(gridMetrics.rows, resize.startSize.rows + Math.round((event.clientY - resize.startY) / resize.rowStep))),
    };
    resize.nextSize = nextSize;
    setResizePreview(nextSize);
  };
  const endTileResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const resize = tileResizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    if (resize.nextSize.columns !== resize.startSize.columns || resize.nextSize.rows !== resize.startSize.rows) {
      setTileSizes(current => ({ ...current, [resize.cameraId]: resize.nextSize }));
    }
    tileResizeRef.current = null;
    setResizingCameraId(null);
    setResizePreview(null);
  };
  const cancelTileResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (tileResizeRef.current?.pointerId !== event.pointerId) return;
    tileResizeRef.current = null;
    setResizingCameraId(null);
    setResizePreview(null);
  };
  const resizeTileByKeyboard = (cameraId: string, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const current = tileSizes[cameraId] ?? { columns: 1, rows: 1 };
    setTileSizes(existing => ({
      ...existing,
      [cameraId]: {
        columns: Math.max(1, Math.min(gridMetrics.columns, current.columns + (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0))),
        rows: Math.max(1, Math.min(gridMetrics.rows, current.rows + (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0))),
      },
    }));
  };
  const reorderCamera = (cameraId: string, targetCameraId: string) => {
    if (cameraId === targetCameraId) return;
    setCameraOrderIds(current => {
      const order = [...new Set([...current, ...cameras.map(camera => camera.id)])];
      const from = order.indexOf(cameraId);
      const to = order.indexOf(targetCameraId);
      if (from < 0 || to < 0 || from === to) return current;
      const [moved] = order.splice(from, 1);
      order.splice(to, 0, moved);
      return order;
    });
  };
  const startTileDrag = (cameraId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    tileDragRef.current = {
      cameraId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      targetCameraId: null,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveTileDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = tileDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 8) return;
    if (!drag.active) {
      drag.active = true;
      setDraggingCameraId(drag.cameraId);
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.camera-tile');
    const targetId = target?.dataset.cameraId ?? null;
    drag.targetCameraId = targetId && targetId !== drag.cameraId && shown.some(camera => camera.id === targetId)
      ? targetId
      : null;
    setDropTargetCameraId(drag.targetCameraId);
  };
  const endTileDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = tileDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active && drag.targetCameraId) reorderCamera(drag.cameraId, drag.targetCameraId);
    tileDragRef.current = null;
    setDraggingCameraId(null);
    setDropTargetCameraId(null);
  };
  const cancelTileDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (tileDragRef.current?.pointerId !== event.pointerId) return;
    tileDragRef.current = null;
    setDraggingCameraId(null);
    setDropTargetCameraId(null);
  };
  const moveCameraByKeyboard = (cameraId: string, direction: -1 | 1) => {
    setCameraOrderIds(current => {
      const order = [...new Set([...current, ...cameras.map(camera => camera.id)])];
      const from = order.indexOf(cameraId);
      const to = Math.max(0, Math.min(order.length - 1, from + direction));
      if (from < 0 || from === to) return current;
      const [moved] = order.splice(from, 1);
      order.splice(to, 0, moved);
      return order;
    });
  };
  const handleTileDragKeyDown = (cameraId: string, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
      ? -1
      : event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : 0;
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    moveCameraByKeyboard(cameraId, direction);
  };
  const setStreamState = useCallback((cameraId: string, status: string) => {
    setStreamStates(current => current[cameraId] === status
      ? current
      : { ...current, [cameraId]: status });
  }, []);
  const changeLayout = (value: string) => {
    setQualityOverrides({});
    if (value !== '1x1') {
      lastRegularLayout.current = value;
      focusedLayout.current = null;
      setFocusedCameraId(null);
    }
    setLayout(value);
  };
  const enterFocusedCamera = (camera: Camera) => {
    const previousLayout = focusedLayout.current?.previousLayout
      ?? (layout === '1x1' ? lastRegularLayout.current : layout);
    focusedLayout.current = { cameraId: camera.id, previousLayout };
    setFocusedCameraId(camera.id);
    setQualityOverrides({});
    setLayout('1x1');
    onSelect(camera);
  };
  const exitExpandedView = async (camera: Camera) => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch (error) {
        setFullscreenError(error instanceof Error ? error.message : 'Unable to exit fullscreen.');
        return;
      }
    }
    if (focusedLayout.current?.cameraId === camera.id) {
      const previousLayout = focusedLayout.current.previousLayout;
      focusedLayout.current = null;
      setFocusedCameraId(null);
      changeLayout(previousLayout);
    }
  };
  useEffect(() => {
    if (!tour || availableForView.length < 2) return;
    const timer = setInterval(() => {
      const currentIndex = availableForView.findIndex(camera => camera.id === selectedId);
      onSelect(availableForView[(currentIndex + 1) % availableForView.length]);
    }, 8000);
    return () => clearInterval(timer);
  }, [tour, availableForView, onSelect, selectedId]);
  useEffect(() => {
    const syncFullscreenState = () => {
      const activeElement = document.fullscreenElement;
      setFull(activeElement === liveCenterRef.current);
      const nextFullscreenTile =
        activeElement instanceof HTMLElement && activeElement.id.startsWith('tile-')
          ? activeElement.id.slice('tile-'.length)
          : null;
      setFullscreenTile(nextFullscreenTile);
      setQualityOverrides({});
    };
    document.addEventListener('fullscreenchange', syncFullscreenState);
    return () => document.removeEventListener('fullscreenchange', syncFullscreenState);
  }, []);
  const fullscreen = async (id?: string) => {
    const target = id ? document.getElementById(`tile-${id}`) : liveCenterRef.current;
    if (!target || typeof target.requestFullscreen !== 'function') {
      setFullscreenError('Fullscreen is not supported in this browser.');
      return;
    }
    setFullscreenError('');
    try {
      if (document.fullscreenElement === target) {
        await document.exitFullscreen();
        return;
      }
      if (document.fullscreenElement) await document.exitFullscreen();
      await target.requestFullscreen();
    } catch (error) {
      setFullscreenError(error instanceof Error ? error.message : 'Unable to enter fullscreen.');
    }
  };
  return <div className={`workspace ${autoHidePanels ? 'auto-hide-panels' : ''}`}>
    <div
      className={`tree-panel-hover-wrap ${treeOpen ? 'is-open' : ''}`}
      onMouseEnter={() => { if (autoHidePanels) setTreeOpen(true); }}
      onMouseLeave={() => { if (autoHidePanels) setTreeOpen(false); }}
    >
      {treeOpen ? <aside className="tree-panel">
        <div className="panel-heading"><strong>Branch &amp; Device Tree</strong>{hiddenCameraIds.size > 0 && <span className="hidden-camera-count">{hiddenCameraIds.size} HIDDEN</span>}<button className="icon-button" aria-label="Collapse Branch Tree" aria-expanded={treeOpen} onClick={() => setTreeOpen(false)}>‹</button></div>
        <div className="tree-search"><input value={search} onChange={e => setSearch(e.target.value)} placeholder={`Filter ${branches.length} branches, ${cameras.length} cams...`} aria-label="Filter branches and cameras"/></div>
        <div className="tree-list">
          {branches.map((branch, branchIndex) => {
            const branchCams = visible.filter(camera => camera.branch_id === branch.id);
            return <details key={branch.id} open={search.length > 0 || branchIndex < 3} className="branch-tree">
              <summary><span className="folder-mark">▣</span><span className="branch-label">{branch.code} · {branch.name}</span><span className="count-mono">{branchCams.filter(c => isTileStreamActive(c.id) && streamStates[c.id] === 'live' && shown.some(item => item.id === c.id)).length}/{branchCams.length}</span></summary>
              <ul>{branchCams.map(camera => {
                const isHidden = hiddenCameraIds.has(camera.id);
                const isShown = shown.some(item => item.id === camera.id);
                const isPaused = isShown && (
                  !streaming ||
                  !pageVisible ||
                  (!visibleTileIds.has(camera.id) && fullscreenTile !== camera.id)
                );
                const canAdd = !isShown && shown.length < visibleSlots;
                return <li
                  key={camera.id}
                  className={`${selectedId === camera.id ? 'selected' : ''} ${isHidden ? 'camera-hidden' : ''}`}
                  title={isHidden ? 'Select to restore this camera tile' : canAdd ? 'Select to add this camera to an empty tile' : 'Select camera'}
                  role="button"
                  tabIndex={0}
                  aria-label={`${isHidden || canAdd ? 'Add' : 'Select'} ${camera.name}${isHidden ? ' to the live grid' : ''}`}
                  onClick={() => selectTreeCamera(camera)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      selectTreeCamera(camera);
                    }
                  }}
                >
                  <span className={`status-dot ${isHidden ? 'hidden-dot' : isPaused ? 'paused-dot' : streamStates[camera.id] === 'live' ? 'online-dot' : streamStates[camera.id] === 'connecting' ? 'connecting-dot' : 'offline-dot'}`}/><span>{camera.name}</span><em>{isHidden || canAdd ? 'ADD' : isPaused ? 'PAUSED' : camera.online ? camera.resolution : 'OFF'}</em>
                </li>;
              })}</ul>
            </details>;
          })}
          {!branches.length && <div className="empty-note">No branches found. Add a branch from Devices.</div>}
        </div>
      </aside> : <button className="tree-reopen" aria-label="Expand Branch Tree" aria-expanded={treeOpen} title="Hover to open Branch & Device Tree" onClick={() => setTreeOpen(true)}>›</button>}
    </div>

    <main className="live-center" ref={liveCenterRef}>
      {fullscreenError&&<div className="notice-line" role="status">{fullscreenError}<button type="button" onClick={()=>setFullscreenError('')}>Dismiss</button></div>}
       <div ref={gridWellRef} className={`grid-well ${gridColumns === 1 ? 'grid-well-one-up' : ''}`} style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0,1fr))`, gridTemplateRows: `repeat(${gridRows}, minmax(130px,1fr))` }}>
        {loading && !cameras.length && Array.from({length: visibleSlots},(_,i)=><div className="camera-skeleton" key={i}><span/><div/><small>LOADING INVENTORY</small></div>)}
        {shown.map((camera, index) => {
          const branch = branches.find(b => b.id === camera.branch_id);
          const streamState = streamStates[camera.id]
            ?? (!camera.online ? 'disabled' : camera.stream_key && branch?.tailscale_domain ? 'connecting' : 'configuration');
          const streamActive = isTileStreamActive(camera.id);
          const isLive = streamActive && streamState === 'live';
          const autoHd = layout === '1x1' || fullscreenTile === camera.id;
          const useHd = qualityOverrides[camera.id] ?? autoHd;
          const tileMuted = !unmutedCameraIds.has(camera.id);
          const actualResolution = videoResolutions[camera.id];
          const actualResolutionLabel = getResolutionLabel(actualResolution);
          const streamStartDelayMs = shown
            .slice(0, index)
            .filter(item => isTileStreamActive(item.id))
            .length * 120;
          const savedTileSize = tileSizes[camera.id] ?? { columns: 1, rows: 1 };
          const previewTileSize = resizingCameraId === camera.id && resizePreview ? resizePreview : savedTileSize;
          const activeTileSize = {
            columns: Math.max(1, Math.min(gridMetrics.columns, previewTileSize.columns)),
            rows: Math.max(1, Math.min(gridMetrics.rows, previewTileSize.rows)),
          };
          const tileLarge = activeTileSize.columns > 1 || activeTileSize.rows > 1;
          const isExpandedView = full || fullscreenTile === camera.id || focusedCameraId === camera.id;
          const activeHd = useHd;
          const streamSource = camera.stream_key
            ? activeHd ? `${camera.stream_key}-HD` : camera.stream_key
            : undefined;
          const tileLabel = !camera.online
            ? 'DISABLED'
            : !streaming
              ? 'PAUSED'
              : !pageVisible
                ? 'TAB HIDDEN'
                : !isTileInViewport(camera.id)
                  ? 'OFF-SCREEN'
                  : isLive
                    ? 'LIVE'
                    : streamState === 'connecting'
                      ? 'CONNECTING'
                      : streamState === 'offline'
                        ? 'OFFLINE'
                        : 'CONFIG REQUIRED';
          return <article
            key={camera.id}
            id={`tile-${camera.id}`}
            data-camera-id={camera.id}
            style={{ gridColumn: `span ${activeTileSize.columns}`, gridRow: `span ${activeTileSize.rows}` }}
            className={`camera-tile ${camera.id === (fullscreenTile || selectedId) ? 'tile-selected' : ''} ${tileLarge ? 'tile-resized' : ''} ${resizingCameraId === camera.id ? 'is-resizing' : ''} ${draggingCameraId === camera.id ? 'is-dragging' : ''} ${dropTargetCameraId === camera.id ? 'is-drop-target' : ''}`}
            onClick={() => onSelect(camera)}
          >
            <header className="tile-top"><span className={`status-dot ${isLive ? 'online-dot' : streamState === 'connecting' ? 'connecting-dot' : 'offline-dot'}`}/><strong>{branch?.code} · {camera.name}</strong><span className="tile-channel">CH{String(index + 1).padStart(2,'0')}</span></header>
            <div className="tile-video">{streamActive ? <CameraStream camera={camera} host={branch?.tailscale_domain} source={camera.online ? streamSource : undefined} fallbackSource={activeHd ? camera.stream_key ?? undefined : undefined} muted={tileMuted} startDelayMs={streamStartDelayMs} onSourceFallback={() => setQualityOverrides(current => ({ ...current, [camera.id]: false }))} onStatus={status => setStreamState(camera.id, status)} onResolutionChange={resolution => updateVideoResolution(camera.id, resolution)}/> : <div className="stream-state"><Pause size={22}/><strong>{streaming ? !pageVisible ? 'TAB HIDDEN' : !isTileInViewport(camera.id) ? 'STREAM PAUSED OFF-SCREEN' : 'CONNECTING TO CAMERA' : 'STREAM PAUSED'}</strong><span>{streaming && pageVisible && !isTileInViewport(camera.id) ? 'Scroll into view to resume this stream' : streaming && !pageVisible ? 'Streams resume when this tab is active' : 'Start All to resume live video'}</span></div>}
              <div className="tile-hover-actions">
                <button
                  className="tile-drag-handle"
                  title="Drag to move this camera tile; use arrow keys to reorder"
                  aria-label={`Move ${camera.name}; use arrow keys to reorder`}
                  onPointerDown={event => startTileDrag(camera.id, event)}
                  onPointerMove={moveTileDrag}
                  onPointerUp={endTileDrag}
                  onPointerCancel={cancelTileDrag}
                  onLostPointerCapture={cancelTileDrag}
                  onKeyDown={event => handleTileDragKeyDown(camera.id, event)}
                  onClick={event => event.stopPropagation()}
                ><Grip size={15}/></button>
                <button title="Select camera" onClick={e => { e.stopPropagation(); onSelect(camera); }}><CameraIcon size={15}/></button>
                <button title={tileMuted ? 'Unmute' : 'Mute'} aria-label={`${tileMuted ? 'Unmute' : 'Mute'} ${camera.name}`} aria-pressed={!tileMuted} onClick={e => { e.stopPropagation(); setUnmutedCameraIds(current => { const next = new Set(current); if (next.has(camera.id)) next.delete(camera.id); else next.add(camera.id); return next; }); }}>{tileMuted ? <VolumeX size={15}/> : <Volume2 size={15}/>}</button>
                <button title={tileLarge ? 'Restore normal tile size' : 'Quickly enlarge tile'} aria-label={`${tileLarge ? 'Restore normal size for' : 'Quickly enlarge'} ${camera.name}`} aria-pressed={tileLarge} onClick={e => { e.stopPropagation(); toggleTileSize(camera.id); }}>{tileLarge ? <ZoomOut size={15}/> : <ZoomIn size={15}/>}</button>
                <button title="Fullscreen camera" onClick={e => { e.stopPropagation(); void fullscreen(camera.id); }}><Maximize2 size={15}/></button>
                <button title="Expand camera" onClick={e => { e.stopPropagation(); enterFocusedCamera(camera); }}><Expand size={15}/></button>
                <button
                  title={isExpandedView ? 'Return to normal view' : `Remove ${camera.name} tile from Live view; keep its Devices record`}
                  aria-label={isExpandedView ? `Return ${camera.name} to normal view` : `Remove ${camera.name} tile from Live view; keep its Devices record`}
                  onClick={e => { e.stopPropagation(); if (isExpandedView) void exitExpandedView(camera); else hideCamera(camera); }}
                >{isExpandedView ? <Minimize2 size={15}/> : <Trash2 size={15}/>}</button>
              </div>
            </div>
            <footer className="tile-bottom">
              <span>{camera.code}</span>
              <span className={`actual-resolution-badge ${actualResolution ? 'has-resolution' : ''}`} title={actualResolution ? `Decoded video: ${actualResolution.width}×${actualResolution.height}` : 'Actual resolution appears after video decoding'} aria-label={actualResolution ? `Actual decoded resolution ${actualResolution.width} by ${actualResolution.height}` : 'Actual resolution not yet available'}>{actualResolutionLabel ?? '—'}</span>
              <button className={`quality-toggle ${activeHd ? 'quality-hd' : ''}`} type="button" title={`Request ${activeHd ? '2K main stream' : 'sub-stream'}`} aria-label={`Request ${activeHd ? 'sub-stream' : '2K main stream'} for ${camera.name}`} aria-pressed={activeHd} onClick={event => { event.stopPropagation(); setQualityOverrides(current => ({ ...current, [camera.id]: !(current[camera.id] ?? autoHd) })); }}>{activeHd ? 'HD' : 'SD'}</button>
              <span>{tileLabel}</span>
            </footer>
             <button
               className="tile-resize-handle"
               type="button"
               title={`Drag to resize ${camera.name}; use arrow keys to adjust`}
               aria-label={`Resize ${camera.name}. Drag the corner or use arrow keys`}
               onPointerDown={event => startTileResize(camera.id, event)}
               onPointerMove={moveTileResize}
               onPointerUp={endTileResize}
               onPointerCancel={cancelTileResize}
               onLostPointerCapture={cancelTileResize}
               onKeyDown={event => resizeTileByKeyboard(camera.id, event)}
               onClick={event => event.stopPropagation()}
             ><MoveDiagonal2 size={15}/></button>
          </article>;
        })}
        {!loading && shown.length === 0 && <div className="grid-empty">{cameras.length ? 'No cameras match this filter.' : 'No cameras in inventory. Add cameras from Devices.'}</div>}
      </div>
      <footer className="live-toolbar">
        <div className="layout-controls"><span className="toolbar-label">LAYOUT</span>{['1x1','2x2','3x3','4x4','4x5'].map(value => <button key={value} className={`control-button ${layout === value ? 'is-active' : ''}`} onClick={() => { if (tour) setTour(false); changeLayout(value); }}>{value}</button>)}</div>
        <div className="toolbar-actions">
          <button className={`control-button ${tour ? 'is-active' : ''}`} onClick={() => {
            if (tour) {
              setTour(false);
              changeLayout(restoreLayout.current);
            } else {
              restoreLayout.current = layout;
              if (!selectedId && cameras[0]) onSelect(cameras[0]);
              changeLayout('1x1');
              setTour(true);
            }
          }}><Radio size={14}/>{tour ? 'Stop Tour' : 'Auto-Sequence Tour'}</button>
          <button className={`control-button ${full ? 'is-active' : ''}`} type="button" aria-pressed={full} onClick={() => { void fullscreen(); }}><Maximize2 size={14}/>{full ? 'Exit Fullscreen' : 'TV Fullscreen'}</button>
          <button className={`control-button ${streaming ? 'danger-outline' : 'is-active'}`} onClick={() => setStreaming(!streaming)}>{streaming ? <Pause size={14}/> : <Play size={14}/>} {streaming ? 'Stop All' : 'Start All'}</button>
        </div>
         <div className="toolbar-status"><span className={`status-dot ${liveCount ? 'online-dot' : 'offline-dot'}`}/>{liveCount} / {cameras.length} LIVE</div>
      </footer>
    </main>
    <div
      className={`ptz-panel-hover-wrap ${ptzOpen ? 'is-open' : ''}`}
      onMouseEnter={() => { if (autoHidePanels) setPtzOpen(true); }}
      onMouseLeave={() => { if (autoHidePanels) setPtzOpen(false); }}
    >
      {ptzOpen ? <PtzPanel camera={cameras.find(c => c.id === selectedId)} onClose={() => setPtzOpen(false)}/> : <button className="ptz-reopen" onClick={() => setPtzOpen(true)} aria-label="Expand PTZ panel" aria-expanded={ptzOpen} title="Hover to open PTZ controller">‹ PTZ</button>}
    </div>
  </div>;
}
