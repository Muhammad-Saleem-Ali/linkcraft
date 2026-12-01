'use client';
import { useCallback, useEffect, useRef } from 'react';

export const earningsUpdatedEvent = 'earnings-updated';

export function useEarningsRefresh(load) {
    const pending = useRef(null);
    const refresh = useCallback(() => {
        pending.current?.abort();
        pending.current = new AbortController();
        load(pending.current.signal);
    }, [load]);
    useEffect(() => {
        refresh();
        const onVisible = () => {
            if (document.visibilityState === 'visible') refresh();
        };
        window.addEventListener(earningsUpdatedEvent, refresh);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            pending.current?.abort();
            window.removeEventListener(earningsUpdatedEvent, refresh);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [refresh]);
    return refresh;
}
