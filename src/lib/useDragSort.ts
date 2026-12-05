import { useState } from 'react';
import { moveItem } from './files';

/** Tiny HTML5 drag-and-drop reorder helper for grids of tiles. */
export function useDragSort<T>(items: T[], setItems: (next: T[]) => void) {
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  const bind = (i: number) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      setDragIdx(i);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
    },
    onDragOver: (e: React.DragEvent) => {
      if (dragIdx === null) return; // ignore files dragged in from the desktop
      e.preventDefault();
      if (overIdx !== i) setOverIdx(i);
    },
    onDrop: (e: React.DragEvent) => {
      if (dragIdx === null) return;
      e.preventDefault();
      e.stopPropagation();
      if (dragIdx !== i) setItems(moveItem(items, dragIdx, i));
      setDragIdx(null);
      setOverIdx(null);
    },
    onDragEnd: () => {
      setDragIdx(null);
      setOverIdx(null);
    },
    className: `${dragIdx === i ? 'dragging' : ''} ${overIdx === i && dragIdx !== i ? 'target' : ''}`,
  });

  return bind;
}
