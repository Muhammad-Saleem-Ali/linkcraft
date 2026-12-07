'use client';
import { useCallback, useEffect, useRef } from 'react';

export function usePageData(load, enabled = true) {
    const pending = useRef(null);
    const refresh = useCallback(async () => {
        if (!enabled) return;
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        try {
            return await load(controller.signal);
        } finally {
            if (pending.current === controller) pending.current = null;
        }
    }, [enabled, load]);

    useEffect(() => {
        if (!enabled) return;
        refresh();
        // Back/forward navigation can restore the page without remounting React.
        function onHistoryRestore(event) {
            if (event.persisted) refresh();
        }
        window.addEventListener('pageshow', onHistoryRestore);
        return () => {
            pending.current?.abort();
            window.removeEventListener('pageshow', onHistoryRestore);
        };
    }, [enabled, refresh]);
    return refresh;
}
