'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, FileText, Upload, X } from 'lucide-react';
import { authFetch } from '@/utils/auth';
import { convertToPkr, parseAmazonCsv } from '@/utils/amazonCsv';
import { formatPkr } from '@/utils/currency';

const currencyCodes = [...new Set(['USD', 'GBP', 'EUR', 'CAD', 'PKR', ...(Intl.supportedValuesOf?.('currency') || [])])];
const cellStyle = { padding: '0.65rem', verticalAlign: 'top', borderBottom: '1px solid #E2E8F0' };
const amountCellStyle = { ...cellStyle, textAlign: 'right', whiteSpace: 'nowrap' };

function describeRate({ sourceCurrency, pkrPerUnit, rateDate, rateSource }) {
    const rate = Number(pkrPerUnit).toLocaleString('en-PK', { maximumFractionDigits: 6 });
    return [`1 ${sourceCurrency} = ${rate} PKR`, rateSource, rateDate].filter(Boolean).join(' · ');
}

export default function ImportAmazonCsvModal({ onClose, onRefresh, showToast }) {
    const [month, setMonth] = useState('');
    const [sourceCurrency, setSourceCurrency] = useState('');
    const [quote, setQuote] = useState(null);
    const [quoteAttempt, setQuoteAttempt] = useState(0);
    const [pasteOpen, setPasteOpen] = useState(false);
    const [pastedText, setPastedText] = useState('');
    const [draft, setDraft] = useState(null);
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const inFlight = useRef(false);

    const reportMonth = month.trim();
    const canQuote = Boolean(draft && reportMonth && sourceCurrency);
    const pkrPerUnit = quote?.pkrPerUnit;
    const canImport = canQuote && pkrPerUnit > 0 && !busy;

    useEffect(() => {
        if (!draft || !sourceCurrency || !reportMonth || result) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const response = await authFetch('/api/admin/reports/exchange-rate', {
                    method: 'POST',
                    signal: controller.signal,
                    body: JSON.stringify({ sourceCsv: draft.sourceCsv, month: reportMonth, sourceCurrency }),
                });
                const data = await response.json();
                if (!response.ok || !data.success || data.sourceCurrency !== sourceCurrency ||
                    !Number.isFinite(Number(data.pkrPerUnit)) || Number(data.pkrPerUnit) <= 0) {
                    throw new Error(data.error || 'The exchange rate is unavailable.');
                }
                if (!controller.signal.aborted) setQuote(data);
            } catch (err) {
                if (!controller.signal.aborted) setQuote({ error: err.message || 'The exchange rate is unavailable.' });
            }
        }, 300);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [draft, sourceCurrency, reportMonth, quoteAttempt, result]);

    function refreshQuote() {
        setQuote(null);
        setQuoteAttempt(attempt => attempt + 1);
    }

    async function previewReport(source, name = '') {
        if (inFlight.current) return;
        inFlight.current = true;
        setBusy(true);
        setError('');
        try {
            const sourceCsv = typeof source === 'string' ? source : await source.text();
            const { orders, detectedMonth } = parseAmazonCsv(sourceCsv);
            if (!orders.length) {
                setError('Could not read any Amazon report rows. Check the column headings and try again.');
                return;
            }
            setDraft({ sourceCsv, name, orders });
            setMonth(detectedMonth || '');
        } catch (err) {
            setError(err instanceof RangeError ? err.message : 'Could not read the CSV. Check its contents and try again.');
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }

    async function importReport(event) {
        event.preventDefault();
        if (inFlight.current || !canImport) return;
        inFlight.current = true;
        setBusy(true);
        setError('');
        try {
            const response = await authFetch('/api/admin/reports', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sourceCsv: draft.sourceCsv, month: reportMonth, sourceCurrency, pkrPerUnit }),
            });
            const data = await response.json();
            if (!response.ok || !data.success) {
                setError(data.error || 'The report could not be imported.');
                if (response.status === 409) refreshQuote();
                return;
            }
            setResult(data);
            showToast('Amazon report processed.');
            onRefresh?.();
        } catch {
            setError('Could not read the import result. Retry this report with the same currency and reporting month.');
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }

    function close() {
        if (!inFlight.current) onClose();
    }

    const rows = result?.orders || [];
    const unassigned = rows.reduce((sum, row) => sum + (row.status === 'attributed' ? 0 : row.rawCommission), 0);
    return (
        <div onClick={close} style={{
            position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.72)', backdropFilter: 'blur(6px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 99999, padding: '1rem',
        }}>
            <div role="dialog" aria-modal="true" aria-labelledby="amazon-import-title"
                className="ilearner-card animate-fade-in" onClick={e => e.stopPropagation()}
                style={{ width: '100%', maxWidth: '760px', maxHeight: '90vh', overflowY: 'auto', padding: 'clamp(1rem, 4vw, 2rem)' }}>
                <header style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
                    {result ? <CheckCircle2 size={24} color="#059669" /> : <Upload size={24} color="#059669" />}
                    <h3 id="amazon-import-title" style={{ flex: 1, margin: 0, fontSize: '1.25rem' }}>
                        {result ? 'Amazon report imported' : 'Import Amazon earnings'}
                    </h3>
                    <button type="button" aria-label="Close import" disabled={busy} onClick={close}
                        style={{ padding: '0.3rem', border: 0, background: 'transparent', color: '#64748B', cursor: 'pointer' }}>
                        <X size={20} />
                    </button>
                </header>

                {result ? (
                    <div style={{ display: 'grid', gap: '1rem' }}>
                        <p style={{ margin: 0, overflowWrap: 'anywhere' }}>
                            <strong>{result.month}</strong>{draft.name && ` · ${draft.name}`}
                        </p>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '0.75rem' }}>
                            <div className="ilearner-card" style={{ padding: '0.875rem' }}>
                                <span className="input-label">Rows with a partner</span>
                                <div><strong>{result.attributedCount} of {rows.length}</strong></div>
                            </div>
                            <div className="ilearner-card" style={{ padding: '0.875rem' }}>
                                <span className="input-label">Partner balance adjustment</span>
                                <div style={{ color: '#047857' }}><strong>{formatPkr(result.totalCommissionImported)}</strong></div>
                            </div>
                            <div className="ilearner-card" style={{ padding: '0.875rem' }}>
                                <span className="input-label">Unassigned earnings</span>
                                <div style={{ color: '#92400E' }}><strong>{formatPkr(unassigned)}</strong></div>
                            </div>
                        </div>
                        {result.correctedCount > 0 && (
                            <p role="status" style={{ margin: 0, fontSize: '0.875rem' }}>
                                Reconciled {result.correctedCount} previously imported {result.correctedCount === 1 ? 'row' : 'rows'} at the confirmed rate. Partner balances were adjusted by the difference.
                            </p>
                        )}
                        {result.duplicateCount > 0 && (
                            <p role="status" style={{ margin: 0, fontSize: '0.875rem' }}>
                                {result.duplicateCount} {result.duplicateCount === 1 ? 'row was' : 'rows were'} already recorded for this period.
                            </p>
                        )}
                        {rows.some(row => row.status !== 'attributed' && row.trackingId && !row.ascsubtag) && (
                            <p style={{ margin: 0, fontSize: '0.875rem', color: '#475569' }}>
                                Assign dedicated IDs under Affiliates Management → Inspect, then re-import the original file for the same month. For a previously shared main ID, tracking-ID summaries can credit its owner from the first full month after assignment.
                            </p>
                        )}
                        <div style={{ maxHeight: '42vh', overflow: 'auto' }}>
                            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: '0.8125rem', textAlign: 'left' }}>
                                <caption style={{ textAlign: 'left', paddingBottom: '0.5rem', color: '#64748B' }}>
                                    Applied rate · {describeRate(result)}
                                </caption>
                                <thead style={{ background: '#F8FAFC', color: '#475569' }}>
                                    <tr>
                                        <th style={cellStyle}>Reported identifier</th>
                                        <th style={cellStyle}>Link creator</th>
                                        <th style={amountCellStyle}>Amazon earnings</th>
                                        <th style={amountCellStyle}>Balance adjustment</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((row, index) => {
                                        const identifiers = [...new Set([row.trackingId, row.ascsubtag, row.reportedLinkId, row.subtag].filter(Boolean))];
                                        return (
                                            <tr key={index}>
                                                <td style={{ ...cellStyle, fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                                                    {identifiers.length ? identifiers.map(id => <div key={id}>{id}</div>) : 'No identifier'}
                                                </td>
                                                <td style={cellStyle}>
                                                    <strong>{row.status === 'attributed' ? row.partnerName : 'Unassigned'}</strong>
                                                    {row.attributionReason && <div style={{ color: '#64748B' }}>{row.attributionReason}</div>}
                                                    {row.corrected && <div>Currency corrected</div>}
                                                    {row.alreadyRecorded && <div>Already recorded</div>}
                                                </td>
                                                <td style={amountCellStyle}>{formatPkr(row.rawCommission)}</td>
                                                <td style={amountCellStyle}>{formatPkr(row.creditedDelta)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <button type="button" className="btn btn-primary" onClick={close}>Done</button>
                    </div>
                ) : draft ? (
                    <form onSubmit={importReport} style={{ display: 'grid', gap: '1rem' }} aria-busy={busy}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                            <strong style={{ overflowWrap: 'anywhere' }}>{draft.name || 'Pasted CSV'} · {draft.orders.length} {draft.orders.length === 1 ? 'row' : 'rows'}</strong>
                            <button type="button" className="btn-secondary" disabled={busy}
                                onClick={() => { setDraft(null); setSourceCurrency(''); setQuote(null); setError(''); }}>Change report</button>
                        </div>
                        <label className="input-group">
                            <span className="input-label">Reporting month</span>
                            <input className="input-field" type="text" required maxLength={50} value={month} disabled={busy}
                                placeholder="e.g. Dec 2026" onChange={e => {
                                    if (e.target.value.trim() !== reportMonth) setQuote(null);
                                    setMonth(e.target.value);
                                    setError('');
                                }} />
                        </label>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.75rem' }}>
                            <label className="input-group">
                                <span className="input-label">Currency in the Amazon report</span>
                                <select required className="input-field" value={sourceCurrency} disabled={busy}
                                    onChange={e => { setSourceCurrency(e.target.value); setQuote(null); setError(''); }}>
                                    <option value="">Select report currency</option>
                                    {currencyCodes.map(code => <option key={code} value={code}>{code}</option>)}
                                </select>
                            </label>
                        </div>
                        {canQuote && (
                            quote?.error ? <div role="alert">
                                <p>{quote.error}</p>
                                <button type="button" className="btn-secondary" onClick={refreshQuote}>Retry exchange rate</button>
                            </div> : <p role="status" style={{ margin: 0 }}>
                                {quote ? `Exchange rate · ${describeRate(quote)}` : 'Looking up the exchange rate…'}
                            </p>
                        )}
                        {pkrPerUnit > 0 && (
                            <div style={{ overflowX: 'auto' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8125rem', textAlign: 'left' }}>
                                    <caption style={{ textAlign: 'left', fontWeight: 700, paddingBottom: '0.5rem' }}>
                                        Import preview{draft.orders.length > 5 && ' · first 5 rows'}
                                    </caption>
                                    <thead><tr>
                                        <th style={cellStyle}>Report row</th><th style={amountCellStyle}>Clicks</th>
                                        <th style={amountCellStyle}>Sales</th><th style={amountCellStyle}>Amazon earnings</th>
                                    </tr></thead>
                                    <tbody>{draft.orders.slice(0, 5).map((row, i) => (
                                        <tr key={i}>
                                            <td style={cellStyle}>{row.trackingId || row.ascsubtag || row.productName}</td>
                                            <td style={amountCellStyle}>{row.clicks ?? '—'}</td>
                                            <td style={amountCellStyle}>{formatPkr(convertToPkr(row.revenue, pkrPerUnit))}</td>
                                            <td style={amountCellStyle}>{formatPkr(convertToPkr(row.commission, pkrPerUnit))}</td>
                                        </tr>
                                    ))}</tbody>
                                </table>
                            </div>
                        )}
                        <p style={{ margin: 0, fontSize: '0.8125rem', color: '#475569' }}>
                            New imports use the latest available rate. Re-importing the original file for the same month keeps its saved rate.
                        </p>
                        <button type="submit" className="btn btn-primary" disabled={!canImport}>{busy ? 'Importing…' : 'Confirm import'}</button>
                    </form>
                ) : (
                    <div style={{ display: 'grid', gap: '1rem' }} aria-busy={busy}>
                        <div style={{ padding: '1rem', border: '2px dashed #CBD5E1', borderRadius: '12px', background: '#F8FAFC' }}>
                            <label className="input-group">
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700 }}>
                                    <FileText size={18} color="#059669" /> Choose an Amazon CSV or TSV
                                </span>
                                <input type="file" accept=".csv,.tsv,.txt" disabled={busy}
                                    onChange={e => {
                                        const file = e.target.files?.[0];
                                        e.target.value = '';
                                        if (file) previewReport(file, file.name);
                                    }} />
                            </label>
                        </div>
                        <button type="button" className="btn btn-secondary" disabled={busy} aria-expanded={pasteOpen}
                            onClick={() => setPasteOpen(!pasteOpen)}>{pasteOpen ? 'Hide CSV text' : 'Paste CSV text'}</button>
                        {pasteOpen && (
                            <>
                                <label className="input-group">
                                    <span className="input-label">CSV text</span>
                                    <textarea className="input-field" rows={5} value={pastedText} disabled={busy}
                                        onChange={e => { setPastedText(e.target.value); setError(''); }} />
                                </label>
                                <button type="button" className="btn btn-primary" disabled={busy || !pastedText.trim()}
                                    onClick={() => previewReport(pastedText)}>Preview pasted CSV</button>
                            </>
                        )}
                    </div>
                )}
                {error && <p role="alert" style={{ color: '#B91C1C' }}>{error}</p>}
            </div>
        </div>
    );
}
