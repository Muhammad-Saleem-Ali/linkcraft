'use client';
import { useState } from 'react';

export function readTrackingIds(form) {
    const fields = new FormData(form);
    const tags = fields.getAll('trackingId');
    return fields.getAll('countryCode').map((countryCode, index) => ({
        countryCode,
        tag: tags[index].trim().toLowerCase(),
    }));
}

export default function TrackingIdFields({ marketplaces, assignedIds = [], disabled = false }) {
    const currentByCountry = new Map(assignedIds.filter(id => id.active).map(id => [id.countryCode, id.tag]));
    const available = marketplaces.filter(market => !currentByCountry.has(market.countryCode));
    const firstMarket = available.find(market => market.isPrimary) || available[0];
    const [rows, setRows] = useState(() => [{ key: 0, countryCode: firstMarket?.countryCode || '' }]);
    const selected = new Set(rows.map(row => row.countryCode));
    const remaining = marketplaces.filter(market => !selected.has(market.countryCode));

    function addRow() {
        const nextMarket = remaining.find(market => !currentByCountry.has(market.countryCode));
        setRows([...rows, { key: rows.at(-1).key + 1, countryCode: nextMarket?.countryCode || '' }]);
    }

    return (
        <fieldset disabled={disabled} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <legend className="input-label" style={{ marginBottom: '0.5rem' }}>Marketplace tracking IDs</legend>
            {rows.map(row => {
                const currentTag = currentByCountry.get(row.countryCode);
                return (
                    <div key={row.key} style={{ display: 'grid', gap: '0.5rem', padding: '0.75rem', marginBottom: '0.5rem', border: '1px solid #E2E8F0', borderRadius: '10px' }}>
                        <label className="input-group">
                            Marketplace
                            <select name="countryCode" className="input-field" required value={row.countryCode}
                                onChange={event => setRows(rows.map(item => item.key === row.key ? { ...item, countryCode: event.target.value } : item))}>
                                <option value="">Select a marketplace</option>
                                {marketplaces.filter(market => market.countryCode === row.countryCode || !selected.has(market.countryCode)).map(market => (
                                    <option key={market.countryCode} value={market.countryCode}>
                                        {market.countryName} ({market.domain}){currentByCountry.has(market.countryCode) ? ' · Replace ID' : ''}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="input-group">
                            {currentTag ? 'Replacement tracking ID' : 'Amazon tracking ID'}
                            <input name="trackingId" className="input-field" required maxLength={100}
                                autoCapitalize="none" spellCheck={false} placeholder="e.g. sarahshop-20" />
                        </label>
                        {currentTag && <small>Saving replaces <strong>{currentTag}</strong> for this marketplace.</small>}
                        {rows.length > 1 && (
                            <button type="button" className="btn btn-secondary" style={{ justifySelf: 'start', padding: '0.25rem 0.625rem' }}
                                onClick={() => setRows(rows.filter(item => item.key !== row.key))}>Remove row</button>
                        )}
                    </div>
                );
            })}
            {rows.length < marketplaces.length && (
                <button type="button" className="btn btn-secondary" disabled={rows.some(row => !row.countryCode)} onClick={addRow}>
                    Add another marketplace
                </button>
            )}
        </fieldset>
    );
}
