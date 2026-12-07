'use client';
import { useEffect } from 'react';

export default function SessionWatcher() {
    useEffect(() => {
        function onStorage(event) {
            if (event.key === 'linkcraft_token' && !event.newValue && !window.location.pathname.startsWith('/login')) {
                window.location.href = '/login';
            }
        }
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, []);
    return null;
}
