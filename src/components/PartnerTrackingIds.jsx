'use client';
import { useEffect, useState } from 'react';
import { authFetch } from '@/utils/auth';
import TrackingIdFields, { readTrackingIds } from '@/components/TrackingIdFields';
import { mainTrackingEmail } from '@/utils/mainTrackingAccount';

async function requestIds(endpoint, options) {
    const response = await authFetch(endpoint, options);
    const data = await response.json();
    if (!response.ok || !data.success || !Array.isArray(data.trackingIds)) {
        throw new Error(data.error || 'Could not complete the tracking ID request.');
    }
    return data.trackingIds;
}

export default function PartnerTrackingIds({ userId, email, marketplaces = [], showToast }) {
    const [trackingIds, setTrackingIds] = useState(null);
    const [editing, setEditing] = useState(false);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const endpoint = `/api/admin/users/${encodeURIComponent(userId)}/tracking-ids`;
    const activeMarkets = marketplaces.filter(market => market.isActive);
    const current = trackingIds?.filter(id => id.active) || [];
    const previous = trackingIds?.filter(id => !id.active) || [];
    const canAssignMain = email?.trim().toLowerCase() === mainTrackingEmail;

    useEffect(() => {
        const controller = new AbortController();
        requestIds(endpoint, { signal: controller.signal })
            .then(ids => { if (!controller.signal.aborted) setTrackingIds(ids); })
            .catch(err => { if (!controller.signal.aborted) setError(err.message); });
        return () => controller.abort();
    }, [endpoint, attempt]);

    async function save(payload, message) {
        if (saving) return;
        setSaving(true);
        setError('');
        try {
            const ids = await requestIds(endpoint, {
                method: 'POST',
                body: JSON.stringify(payload),
            });
            setTrackingIds(ids);
            setEditing(false);
            showToast?.(message);
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(false);
        }
    }

    function submit(event) {
        event.preventDefault();
        const assignments = readTrackingIds(event.currentTarget);
        if (assignments.some(id => !id.tag)) {
            setError('Enter a tracking ID for every marketplace.');
            return;
        }
        save({ trackingIds: assignments }, 'Tracking IDs saved.');
    }

    return (
        <section style={{ marginBottom: '1.25rem', padding: '1rem', borderRadius: '14px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <h4 style={{ margin: 0 }}>Amazon tracking IDs</h4>
            <p style={{ fontSize: '0.8125rem', color: '#475569', margin: '0.375rem 0 0.875rem' }}>
                Assign one Amazon Associates ID per marketplace. Main marketplace IDs are reserved for {mainTrackingEmail}.
            </p>
            {error && <p role="alert" style={{ color: '#B91C1C' }}>{error}</p>}
            {trackingIds === null && (error ? (
                <button className="btn-secondary" type="button" onClick={() => { setError(''); setAttempt(n => n + 1); }}>Retry</button>
            ) : <p role="status">Loading tracking IDs…</p>)}
            {trackingIds && (
                <>
                    {current.length ? (
                        <ul aria-label="Current tracking IDs" style={{ listStyle: 'none', margin: '0 0 0.75rem', padding: 0 }}>
                            {current.map(id => (
                                <li key={id.tag} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', padding: '0.5rem 0', borderBottom: '1px solid #E2E8F0' }}>
                                    <span><strong>{id.countryCode}</strong> · <code style={{ overflowWrap: 'anywhere' }}>{id.tag}</code></span>
                                    {!editing && activeMarkets.some(market => market.countryCode === id.countryCode) && (
                                        <button type="button" className="btn btn-secondary" style={{ padding: '0.25rem 0.5rem' }} disabled={saving}
                                            aria-label={`Stop using this tracking ID for ${id.countryCode}`}
                                            onClick={() => save({ countryCode: id.countryCode, tag: '' }, `Tracking ID removed from new ${id.countryCode} links.`)}>
                                            Stop using ID
                                        </button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    ) : <p>No dedicated tracking IDs assigned.</p>}
                    {previous.length > 0 && (
                        <details style={{ marginBottom: '0.875rem', fontSize: '0.8125rem' }}>
                            <summary>Previous tracking IDs ({previous.length})</summary>
                            <ul style={{ paddingLeft: '1.25rem' }}>
                                {previous.map(id => <li key={id.tag}>{id.countryCode} · <code>{id.tag}</code></li>)}
                            </ul>
                        </details>
                    )}
                    {canAssignMain && !editing && marketplaces.length > 0 && (
                        <div style={{ marginBottom: '0.75rem' }}>
                            <p>Assigning all main IDs replaces this account’s current marketplace IDs. Earlier shared earnings keep their original attribution.</p>
                            <button type="button" className="btn-secondary" disabled={saving}
                                onClick={() => save({ assignAllMainIds: true }, 'Main marketplace tracking IDs assigned.')}>
                                Assign all main tracking IDs
                            </button>
                        </div>
                    )}
                    {activeMarkets.length === 0 ? <p>Activate a marketplace in Amazon Tags to assign a tracking ID.</p> : editing ? (
                        <form onSubmit={submit}>
                            <TrackingIdFields marketplaces={activeMarkets} assignedIds={current} disabled={saving} />
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
                                <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save tracking IDs'}</button>
                                <button className="btn btn-secondary" type="button" disabled={saving} onClick={() => { setError(''); setEditing(false); }}>Cancel</button>
                            </div>
                        </form>
                    ) : (
                        <button className="btn btn-primary" type="button" disabled={saving} onClick={() => { setError(''); setEditing(true); }}>
                            Assign tracking IDs
                        </button>
                    )}
                </>
            )}
        </section>
    );
}
