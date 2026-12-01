'use client';

import { useRef, useState } from 'react';
import { CheckCircle2, FileText, Upload, X } from 'lucide-react';
import { authFetch } from '@/utils/auth';
import { parseAmazonCsv } from '@/utils/amazonCsv';

const formatAmount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cellStyle = { padding: '0.65rem', verticalAlign: 'top', borderBottom: '1px solid #E2E8F0' };
const amountCellStyle = { ...cellStyle, textAlign: 'right', whiteSpace: 'nowrap' };

export default function ImportAmazonCsvModal({ isOpen, onClose, onRefresh, showToast }) {
    const [month, setMonth] = useState(() => new Date().toLocaleString('en-US', { month: 'short', year: 'numeric' }));
    const [pasteOpen, setPasteOpen] = useState(false);
    const [pastedText, setPastedText] = useState('');
    const [fileName, setFileName] = useState('');
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(null);
    const [busy, setBusy] = useState(false);
    const inFlight = useRef(false);

    if (!isOpen) return null;

    async function importReport(source, reportingMonth, name = '') {
        if (inFlight.current || !reportingMonth.trim()) return;
        inFlight.current = true;
        setBusy(true);
        setFileName(name);
        setRetry(null);
        setError('');
        let request;
        try {
            const sourceCsv = typeof source === 'string' ? source : await source.text();
            const { orders, detectedMonth } = parseAmazonCsv(sourceCsv);
            if (!orders.length) {
                setError('Could not read any Amazon report rows. Check the column headings and select the file again.');
                return;
            }
            request = { sourceCsv, month: detectedMonth || reportingMonth.trim() };
            const response = await authFetch('/api/admin/reports', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(request),
            });
            const data = await response.json();
            if (!response.ok || !data.success) {
                setRetry(request);
                setError(data.error || 'The report could not be imported.');
                return;
            }
            setResult(data);
            showToast('Amazon report processed.');
            onRefresh?.();
        } catch {
            setRetry(request || null);
            setError(request ? 'The import response could not be read. Retry to check the result.' : 'Could not read the file. Select it again.');
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }

    function close() {
        if (inFlight.current) return;
        setResult(null);
        setError('');
        setRetry(null);
        setPastedText('');
        setPasteOpen(false);
        setFileName('');
        onClose();
    }

    const uploadDisabled = busy || !month.trim();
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
                            <strong>{result.month}</strong>{fileName && ` · ${fileName}`}
                        </p>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '0.75rem' }}>
                            <div className="ilearner-card" style={{ padding: '0.875rem' }}>
                                <span className="input-label">Rows with a partner</span>
                                <div><strong>{result.attributedCount} of {rows.length}</strong></div>
                            </div>
                            <div className="ilearner-card" style={{ padding: '0.875rem' }}>
                                <span className="input-label">New partner credit</span>
                                <div style={{ color: '#047857' }}><strong>{formatAmount.format(result.totalCommissionImported)}</strong></div>
                            </div>
                            <div className="ilearner-card" style={{ padding: '0.875rem' }}>
                                <span className="input-label">Unassigned earnings</span>
                                <div style={{ color: '#92400E' }}><strong>{formatAmount.format(unassigned)}</strong></div>
                            </div>
                        </div>
                        {result.duplicateCount > 0 && (
                            <p role="status" style={{ margin: 0, fontSize: '0.875rem' }}>
                                {result.duplicateCount} {result.duplicateCount === 1 ? 'row was' : 'rows were'} already recorded for this period.
                            </p>
                        )}
                        {rows.some(row => row.status !== 'attributed' && row.trackingId && !row.ascsubtag) && (
                            <p style={{ margin: 0, fontSize: '0.875rem', color: '#475569' }}>
                                For future tracking ID summaries, add a dedicated Amazon-issued ID to each creator under Affiliates Management → Inspect → Amazon tracking IDs.
                            </p>
                        )}
                        <div style={{ maxHeight: '42vh', overflow: 'auto' }}>
                            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: '0.8125rem', textAlign: 'left' }}>
                                <caption style={{ textAlign: 'left', paddingBottom: '0.5rem', color: '#64748B' }}>Amounts in the report currency</caption>
                                <thead style={{ background: '#F8FAFC', color: '#475569' }}>
                                    <tr>
                                        <th style={cellStyle}>Reported identifier</th>
                                        <th style={cellStyle}>Link creator</th>
                                        <th style={amountCellStyle}>Amazon earnings</th>
                                        <th style={amountCellStyle}>New credit</th>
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
                                                    {row.alreadyRecorded && <div>Already recorded</div>}
                                                </td>
                                                <td style={amountCellStyle}>{formatAmount.format(row.rawCommission)}</td>
                                                <td style={amountCellStyle}>{formatAmount.format(row.alreadyRecorded ? 0 : row.partnerEarned)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <button type="button" className="btn btn-primary" onClick={close}>Done</button>
                    </div>
                ) : (
                    <div style={{ display: 'grid', gap: '1rem' }} aria-busy={busy}>
                        <label className="input-group">
                            <span className="input-label">Reporting month for undated reports</span>
                            <input className="input-field" type="text" value={month} disabled={busy} placeholder="e.g. Dec 2026"
                                onChange={e => { setMonth(e.target.value); setError(''); setRetry(null); }} />
                        </label>
                        <div style={{ padding: '1rem', border: '2px dashed #CBD5E1', borderRadius: '12px', background: '#F8FAFC' }}>
                            <label className="input-group">
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700 }}>
                                    <FileText size={18} color="#059669" /> Choose a CSV or TSV to import
                                </span>
                                <input type="file" accept=".csv,.tsv,.txt" disabled={uploadDisabled}
                                    onChange={e => {
                                        const file = e.target.files?.[0];
                                        e.target.value = '';
                                        if (file) importReport(file, month, file.name);
                                    }} />
                            </label>
                            <p style={{ margin: '0.75rem 0 0', fontSize: '0.8125rem', color: '#475569' }}>
                                Choosing a file imports it immediately. Matched link creators receive their share. Rows with no matching creator appear in admin reports as unassigned.
                            </p>
                        </div>
                        <button type="button" className="btn btn-secondary" disabled={busy} aria-expanded={pasteOpen}
                            onClick={() => setPasteOpen(!pasteOpen)}>{pasteOpen ? 'Hide CSV text' : 'Paste CSV text'}</button>
                        {pasteOpen && (
                            <>
                                <label className="input-group">
                                    <span className="input-label">CSV text</span>
                                    <textarea className="input-field" rows={5} value={pastedText} disabled={busy}
                                        onChange={e => { setPastedText(e.target.value); setRetry(null); setError(''); }} />
                                </label>
                                <button type="button" className="btn btn-primary" disabled={uploadDisabled || !pastedText.trim()}
                                    onClick={() => importReport(pastedText, month)}>Import pasted CSV</button>
                            </>
                        )}
                        {busy && <p role="status" style={{ margin: 0 }}>Importing {fileName || 'report'}…</p>}
                        {error && <p role="alert" style={{ color: '#B91C1C', margin: 0 }}>{error}</p>}
                        {retry && <button type="button" className="btn btn-secondary" disabled={busy}
                            onClick={() => importReport(retry.sourceCsv, retry.month, fileName)}>Retry import for {retry.month}</button>}
                    </div>
                )}
            </div>
        </div>
    );
}
