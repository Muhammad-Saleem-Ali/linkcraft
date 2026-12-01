'use client';
import { useEffect, useState } from 'react';
import { authFetch } from '@/utils/auth';

async function requestIds(endpoint, options) {
    const response = await authFetch(endpoint, options);
    const data = await response.json();
    if (!response.ok || !data.success || !Array.isArray(data.trackingIds)) {
        throw new Error(data.error || 'Could not complete the tracking ID request.');
    }
    return data.trackingIds;
}

export default function PartnerTrackingIds({ userId, marketplaces = [], showToast }) {
    const [trackingIds, setTrackingIds] = useState(null);
    const [selectedCountry, setSelectedCountry] = useState('');
    const [draft, setDraft] = useState(null);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const endpoint = `/api/admin/users/${encodeURIComponent(userId)}/tracking-ids`;
    const activeMarkets = marketplaces.filter(market => market.isActive);
    const market = activeMarkets.find(item => item.countryCode === selectedCountry) ||
        activeMarkets.find(item => item.isPrimary) || activeMarkets[0];
    const currentId = trackingIds?.find(id => id.active && id.countryCode === market?.countryCode)?.tag || '';

    useEffect(() => {
        const controller = new AbortController();
        requestIds(endpoint, { signal: controller.signal })
            .then(ids => { if (!controller.signal.aborted) setTrackingIds(ids); })
            .catch(err => { if (!controller.signal.aborted) setError(err.message); });
        return () => controller.abort();
    }, [endpoint, attempt]);

    async function save(tag) {
        if (!market || saving) return;
        setSaving(true);
        setError('');
        try {
            const ids = await requestIds(endpoint, {
                method: 'POST',
                body: JSON.stringify({ countryCode: market.countryCode, tag }),
            });
            setTrackingIds(ids);
            setDraft(null);
            showToast(tag ? 'Partner tracking ID saved.' : 'The shared marketplace ID is now in use.');
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(false);
        }
    }

    const value = draft ?? currentId;
    const canSave = !saving && value.trim() && value.trim().toLowerCase() !== currentId;
    return (
        <section style={{ marginBottom: '1.25rem', padding: '1rem', borderRadius: '14px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <h4 style={{ margin: 0 }}>Amazon tracking IDs</h4>
            <p style={{ fontSize: '0.8125rem', color: '#475569', margin: '0.375rem 0 0.875rem' }}>
                Enter an ID issued by Amazon Associates exclusively for this partner. Current and previous IDs identify their earnings in tracking reports.
            </p>
            {error && <p role="alert" style={{ color: '#B91C1C' }}>{error}</p>}
            {trackingIds === null && (error ? (
                <button className="btn-secondary" type="button" onClick={() => { setError(''); setAttempt(n => n + 1); }}>Retry</button>
            ) : <p role="status">Loading tracking IDs…</p>)}
            {trackingIds && (market ? (
                <form onSubmit={event => { event.preventDefault(); if (canSave) save(value.trim()); }}>
                    <label style={{ display: 'block', fontSize: '0.8125rem', marginBottom: '0.625rem' }}>
                        Marketplace
                        <select className="input-field" value={market.countryCode} disabled={saving}
                            onChange={event => { setSelectedCountry(event.target.value); setDraft(null); setError(''); }}>
                            {activeMarkets.map(item => <option key={item.countryCode} value={item.countryCode}>{item.countryName}</option>)}
                        </select>
                    </label>
                    <label style={{ display: 'block', fontSize: '0.8125rem' }}>
                        Partner tracking ID
                        <input className="input-field" value={value} disabled={saving} placeholder="Enter Amazon tracking ID"
                            autoCapitalize="none" spellCheck={false} onChange={event => setDraft(event.target.value)}/>
                    </label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.625rem' }}>
                        <button className="btn-primary" type="submit" disabled={!canSave}>
                            {saving ? 'Saving…' : 'Save ID'}
                        </button>
                        {currentId && <button type="button" className="btn-secondary" disabled={saving} onClick={() => save('')}>Use shared marketplace ID</button>}
                    </div>
                </form>
            ) : <p>Activate a marketplace in Amazon Tags to configure a tracking ID.</p>)}
            {trackingIds?.length > 0 && (
                <ul aria-label="Assigned tracking IDs" style={{ display: 'grid', gap: '0.25rem', paddingLeft: '1.25rem', marginBottom: 0, fontSize: '0.8125rem' }}>
                    {trackingIds.map(id => (
                        <li key={id.tag}><strong>{id.tag}</strong> · {id.countryCode} · {id.active ? 'Current' : 'Previous'}</li>
                    ))}
                </ul>
            )}
        </section>
    );
}
