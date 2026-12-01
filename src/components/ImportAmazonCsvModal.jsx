'use client';
import React, { useState, useEffect } from 'react';
import { X, Upload, FileText, CheckCircle2, RefreshCw, Users } from 'lucide-react';
import { authFetch } from '@/utils/auth';
import { amazonPartnerShare, parseAmazonCsv } from '@/utils/amazonCsv';

const KEEP_UNASSIGNED = '__unassigned__';
const EMPTY_USERS = [];

export default function ImportAmazonCsvModal({ isOpen, onClose, onRefresh, showToast, users: propUsers = EMPTY_USERS }) {
    const [rawText, setRawText] = useState('');
    const [fileName, setFileName] = useState('');
    const [parsedData, setParsedData] = useState(null);
    const [month, setMonth] = useState(new Date().toLocaleString('en-US', { month: 'short', year: 'numeric' }));
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [importResult, setImportResult] = useState(null);
    const [importError, setImportError] = useState('');
    const [showPasteArea, setShowPasteArea] = useState(false);
    const [fetchedPartners, setFetchedPartners] = useState([]);
    const [fallbackUserId, setFallbackUserId] = useState('');
    const partners = (propUsers.length ? propUsers : fetchedPartners).filter(p => p.role !== 'admin');

    useEffect(() => {
        if (!isOpen || propUsers.length) return;
        authFetch('/api/admin/users')
            .then(res => res.json())
            .then(data => {
                if (data.success && Array.isArray(data.users)) {
                    setFetchedPartners(data.users);
                }
            })
            .catch(() => {});
    }, [isOpen, propUsers]);

    if (!isOpen) return null;

    const autoMatchPartners = (orders) => {
        return orders.map(ord => {
            if (ord.reportType === 'tracking-summary') return ord;
            const rawTag = (ord.ascsubtag || ord.subtag || '').trim();
            const candidateId = rawTag.includes('__') ? rawTag.split('__')[0] : rawTag;
            let matched = null;
            if (candidateId) {
                const lower = candidateId.toLowerCase();
                matched = partners.find(
                    p =>
                        p.id.toLowerCase() === lower ||
                        (p.storeSlug && p.storeSlug.toLowerCase() === lower) ||
                        (p.email && p.email.toLowerCase() === lower) ||
                        (p.name && p.name.toLowerCase() === lower)
                );
            }
            return {
                ...ord,
                assignedUserId: matched ? matched.id : '',
            };
        });
    };

    const parseReport = (content) => {
        const { orders, detectedMonth } = parseAmazonCsv(content);
        if (detectedMonth) setMonth(detectedMonth);
        setFallbackUserId('');
        setParsedData(autoMatchPartners(orders));
        setImportError(orders.length ? '' : 'Could not read any order rows. Check the CSV headers.');
    };

    const handleFileUpload = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setFileName(file.name);
        setParsedData(null);
        setImportError('');
        const reader = new FileReader();
        reader.onload = (event) => {
            const content = event.target.result;
            setRawText(content);
            parseReport(content);
        };
        reader.onerror = () => setImportError('Could not read this file. Select the CSV again.');
        reader.readAsText(file);
    };

    const handleRowPartnerChange = (rowIdx, partnerId) => {
        setParsedData(prev => prev.map((item, idx) => (idx === rowIdx ? { ...item, assignedUserId: partnerId } : item)));
    };

    const isTrackingSummary = parsedData?.[0]?.reportType === 'tracking-summary';
    const missingRecipientCount = isTrackingSummary && !fallbackUserId
        ? parsedData.filter(row => !row.assignedUserId).length : 0;
    const selectedRecipient = (row) => row.assignedUserId || fallbackUserId;
    const saveDisabled = isSubmitting || Boolean(missingRecipientCount) || !month.trim();

    const handleProcessImport = async () => {
        if (!parsedData?.length || saveDisabled) return;

        setIsSubmitting(true);
        setImportError('');
        try {
            const orders = isTrackingSummary ? parsedData.map(row => {
                const recipient = selectedRecipient(row);
                return { ...row, assignedUserId: recipient === KEEP_UNASSIGNED ? '' : recipient };
            }) : parsedData;
            const res = await authFetch('/api/admin/reports', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    orders,
                    sourceCsv: rawText,
                    month: month.trim(),
                    fallbackUserId: isTrackingSummary ? undefined : fallbackUserId || undefined,
                }),
            });

            const data = await res.json();
            if (data.success) {
                setImportResult(data);
                showToast(data.message || 'Amazon report processed.');
                if (onRefresh) onRefresh();
            } else {
                setImportError(data.error || 'Could not save the report.');
            }
        } catch {
            setImportError('Connection lost while saving. Retry the same CSV and reporting period to check the result.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleReset = () => {
        setRawText('');
        setFileName('');
        setParsedData(null);
        setImportResult(null);
        setImportError('');
        setShowPasteArea(false);
        setFallbackUserId('');
    };

    const handleClose = () => {
        if (isSubmitting) return;
        handleReset();
        onClose();
    };

    const partnersById = new Map(partners.map(p => [p.id, p]));
    const partnerShare = (row) => {
        const partner = partnersById.get(selectedRecipient(row));
        return partner ? amazonPartnerShare(row.commission, partner.commissionRate) : 0;
    };
    const projectedPartnerShare = parsedData?.reduce((sum, row) => sum + partnerShare(row), 0) ?? 0;
    const totalCommissionSum = parsedData ? parsedData.reduce((acc, o) => acc + (o.commission || 0), 0) : 0;
    const resultRows = importResult ? (importResult.orders || importResult.results || []) : [];
    // Show earnings first while preserving the CSV order used to identify a retried import.
    const previewRows = (isTrackingSummary ? parsedData : parsedData?.slice(0, 20) || [])
        .map((order, sourceIndex) => ({ order, sourceIndex }));
    if (isTrackingSummary) previewRows.sort((a, b) => Math.abs(b.order.commission) - Math.abs(a.order.commission));

    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.72)',
                backdropFilter: 'blur(6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 99999,
                padding: '1rem',
            }}
            onClick={handleClose}
        >
            <div
                className="ilearner-card animate-fade-in"
                style={{
                    width: '100%',
                    maxWidth: '760px',
                    maxHeight: '90vh',
                    overflowY: 'auto',
                    backgroundColor: '#FFFFFF',
                    borderRadius: '20px',
                    padding: '2rem',
                    position: 'relative',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Close Button */}
                <button
                    onClick={handleClose}
                    style={{
                        position: 'absolute',
                        right: '1.25rem',
                        top: '1.25rem',
                        background: 'transparent',
                        border: 'none',
                        color: '#64748B',
                        cursor: 'pointer',
                        padding: '0.25rem',
                        borderRadius: '6px',
                    }}
                >
                    <X size={20} />
                </button>

                {/* Header */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.875rem', marginBottom: '1.25rem' }}>
                    <div
                        style={{
                            width: '44px',
                            height: '44px',
                            borderRadius: '12px',
                            backgroundColor: '#ECFDF5',
                            border: '1px solid #A7F3D0',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}
                    >
                        <Upload size={22} color="#059669" />
                    </div>
                    <div>
                        <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                            Import Amazon Earnings CSV
                        </h3>
                        <p style={{ fontSize: '0.8125rem', color: '#64748B', margin: '0.2rem 0 0' }}>
                            Upload reports from Amazon Associates Central to update platform reports & credit partner commissions
                        </p>
                    </div>
                </div>

                {!importResult ? (
                    <div>
                        {/* Month Selector */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', backgroundColor: '#F8FAFC', padding: '0.75rem 1rem', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
                            <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: '#475569' }}>
                                Reporting Period:
                            </span>
                            <input
                                type="text"
                                aria-label="Reporting period"
                                value={month}
                                onChange={(e) => setMonth(e.target.value)}
                                placeholder="e.g. Dec 2026"
                                style={{
                                    padding: '0.35rem 0.75rem',
                                    borderRadius: '6px',
                                    border: '1px solid #CBD5E1',
                                    fontSize: '0.8125rem',
                                    fontWeight: 700,
                                    color: '#0F172A',
                                    width: '140px',
                                    textAlign: 'center',
                                }}
                            />
                        </div>

                        {/* File Upload Drop Zone */}
                        <div
                            style={{
                                border: '2px dashed #CBD5E1',
                                borderRadius: '16px',
                                padding: '1.75rem 1.5rem',
                                textAlign: 'center',
                                backgroundColor: '#F8FAFC',
                                marginBottom: '1rem',
                                cursor: 'pointer',
                            }}
                            onClick={() => document.getElementById('amazon-csv-input')?.click()}
                        >
                            <input
                                id="amazon-csv-input"
                                type="file"
                                accept=".csv,.tsv,.txt"
                                onChange={handleFileUpload}
                                style={{ display: 'none' }}
                            />
                            <div style={{ width: '48px', height: '48px', borderRadius: '50%', backgroundColor: '#EEF2FF', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 0.75rem' }}>
                                <FileText size={24} color="#6366F1" />
                            </div>
                            <h4 style={{ fontSize: '0.9375rem', fontWeight: 700, color: '#0F172A', margin: '0 0 0.25rem' }}>
                                {fileName ? `Selected: ${fileName}` : 'Click to upload Amazon Associates CSV'}
                            </h4>
                            <p style={{ fontSize: '0.7813rem', color: '#64748B', margin: 0 }}>
                                Supports Amazon Tracking ID Summary, Consolidated Summary, and Earnings Report CSV/TSV files
                            </p>
                        </div>

                        {/* Toggle Paste text */}
                        <div style={{ textAlign: 'right', marginBottom: '1rem' }}>
                            <button
                                type="button"
                                onClick={() => setShowPasteArea(!showPasteArea)}
                                style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: '#06B6D4',
                                    fontSize: '0.8125rem',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    textDecoration: 'underline',
                                }}
                            >
                                {showPasteArea ? 'Hide manual paste box' : 'Or paste CSV text manually'}
                            </button>
                        </div>

                        {showPasteArea && (
                            <div style={{ marginBottom: '1rem' }}>
                                <textarea
                                    rows={5}
                                    value={rawText}
                                    onChange={(e) => {
                                        setRawText(e.target.value);
                                        setFileName('');
                                        setParsedData(null);
                                        setImportError('');
                                    }}
                                    placeholder="Paste raw CSV or Tab-separated text here from Amazon..."
                                    style={{
                                        width: '100%',
                                        padding: '0.75rem',
                                        borderRadius: '10px',
                                        border: '1px solid #CBD5E1',
                                        fontFamily: 'monospace',
                                        fontSize: '0.75rem',
                                        boxSizing: 'border-box',
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={() => parseReport(rawText)}
                                    style={{
                                        marginTop: '0.5rem',
                                        padding: '0.45rem 1rem',
                                        borderRadius: '8px',
                                        backgroundColor: '#0F172A',
                                        color: '#FFFFFF',
                                        border: 'none',
                                        fontSize: '0.8125rem',
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                    }}
                                >
                                    Parse Pasted CSV
                                </button>
                            </div>
                        )}

                        {importError && (
                            <p role="alert" style={{ color: '#B91C1C', fontWeight: 600 }}>{importError}</p>
                        )}

                        {/* Preview of Parsed Orders */}
                        {parsedData && parsedData.length > 0 && (
                            <div style={{ marginTop: '1.25rem' }}>
                                {isTrackingSummary && (
                                    <p style={{ fontSize: '0.8125rem', color: '#475569' }}>
                                        This report groups earnings by Amazon tracking ID. Confirm the reporting period and choose who should receive each row.
                                        {' '}Use “Keep unassigned” when the partner is unknown.
                                    </p>
                                )}
                                {/* Bulk Partner Assignment Bar for Store-Level CSVs */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem', padding: '0.875rem 1rem', borderRadius: '12px', backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        <Users size={16} color="#059669" />
                                        <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#14532D' }}>
                                            {isTrackingSummary ? 'Default recipient for this report' : 'Default partner for unmatched rows'}
                                        </span>
                                    </div>
                                    <select
                                        aria-label="Default recipient"
                                        value={fallbackUserId}
                                        onChange={(e) => setFallbackUserId(e.target.value)}
                                        style={{
                                            padding: '0.4rem 0.75rem',
                                            borderRadius: '8px',
                                            border: '1px solid #86EFAC',
                                            backgroundColor: '#FFFFFF',
                                            color: '#0F172A',
                                            fontSize: '0.8125rem',
                                            fontWeight: 600,
                                            minWidth: '240px',
                                        }}
                                    >
                                        <option value="">{isTrackingSummary ? 'Choose for each row' : 'Platform reports only'}</option>
                                        {isTrackingSummary && <option value={KEEP_UNASSIGNED}>Keep unassigned</option>}
                                        {partners.map(p => (
                                            <option key={p.id} value={p.id}>
                                                {p.name} ({p.email}) — {Math.round((p.commissionRate ?? 0.7) * 100)}%
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                    <span style={{ fontSize: '0.875rem', fontWeight: 800, color: '#0F172A' }}>
                                        Report rows ({parsedData.length})
                                    </span>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                        {isTrackingSummary && <span style={{ fontSize: '0.75rem', fontWeight: 700, backgroundColor: '#ECFDF5', color: '#059669', padding: '0.2rem 0.5rem', borderRadius: '6px' }}>
                                            Partner share ${projectedPartnerShare.toFixed(2)}
                                        </span>}
                                        <span style={{ fontSize: '0.75rem', fontWeight: 700, backgroundColor: '#F1F5F9', color: '#475569', padding: '0.2rem 0.5rem', borderRadius: '6px' }}>
                                            Amazon earnings ${totalCommissionSum.toFixed(2)}
                                        </span>
                                    </div>
                                </div>

                                <div style={{ maxHeight: '210px', overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: '10px' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem', textAlign: 'left' }}>
                                        <thead>
                                            <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#64748B' }}>
                                                {!isTrackingSummary && <th style={{ padding: '0.5rem 0.65rem' }}>Item / Store</th>}
                                                <th style={{ padding: '0.5rem 0.65rem' }}>{isTrackingSummary ? 'Tracking ID' : 'Tag / Subtag'}</th>
                                                <th style={{ padding: '0.5rem 0.65rem' }}>Credit To Partner</th>
                                                <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Ordered</th>
                                                <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Amazon earnings</th>
                                                {isTrackingSummary && <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Partner share</th>}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {previewRows.map(({ order: ord, sourceIndex }) => (
                                                <tr key={sourceIndex} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                                    {!isTrackingSummary && <td style={{ padding: '0.5rem 0.65rem', maxWidth: '170px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        <div style={{ fontWeight: 700, color: '#0F172A' }}>{ord.productName}</div>
                                                        <div style={{ fontSize: '0.6875rem', color: '#64748B', fontFamily: 'monospace' }}>{ord.asin}</div>
                                                    </td>}
                                                    <td style={{ padding: '0.5rem 0.65rem', fontFamily: 'monospace', color: ord.ascsubtag?.includes('usr_') ? '#059669' : '#64748B', fontWeight: ord.ascsubtag?.includes('usr_') ? 700 : 500 }}>
                                                        {ord.trackingId || ord.ascsubtag || '—'}
                                                    </td>
                                                    <td style={{ padding: '0.5rem 0.65rem' }}>
                                                        <select
                                                            aria-label={`Recipient for ${ord.trackingId || ord.productName}`}
                                                            value={ord.assignedUserId || ''}
                                                            onChange={(e) => handleRowPartnerChange(sourceIndex, e.target.value)}
                                                            style={{
                                                                padding: '0.25rem 0.4rem',
                                                                borderRadius: '6px',
                                                                border: '1px solid #CBD5E1',
                                                                fontSize: '0.725rem',
                                                                backgroundColor: '#FFFFFF',
                                                                maxWidth: '150px',
                                                            }}
                                                        >
                                                            <option value="">
                                                                {fallbackUserId === KEEP_UNASSIGNED ? 'Default (unassigned)'
                                                                    : fallbackUserId ? `Default (${partnersById.get(fallbackUserId)?.name || 'Partner'})`
                                                                    : isTrackingSummary ? 'Choose recipient' : 'Automatic matching'}
                                                            </option>
                                                            {isTrackingSummary && <option value={KEEP_UNASSIGNED}>Keep unassigned</option>}
                                                            {partners.map(p => (
                                                                <option key={p.id} value={p.id}>{p.name}</option>
                                                            ))}
                                                        </select>
                                                    </td>
                                                    <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', color: '#475569', fontWeight: 600 }}>
                                                        {ord.orderedCount}
                                                    </td>
                                                    <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', fontWeight: 700, color: '#0F172A' }}>
                                                        ${ord.commission.toFixed(2)}
                                                    </td>
                                                    {isTrackingSummary && (
                                                        <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>
                                                            {selectedRecipient(ord) ? `$${partnerShare(ord).toFixed(2)}` : '—'}
                                                        </td>
                                                    )}
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                {!isTrackingSummary && parsedData.length > 20 && (
                                    <span style={{ fontSize: '0.725rem', color: '#64748B', display: 'block', marginTop: '0.375rem' }}>
                                        + {parsedData.length - 20} more rows detected
                                    </span>
                                )}
                                {missingRecipientCount > 0 && (
                                    <p role="status" style={{ fontSize: '0.8125rem', color: '#92400E' }}>
                                        {missingRecipientCount} {missingRecipientCount === 1 ? 'row needs' : 'rows need'} a recipient choice.
                                    </p>
                                )}

                                {/* Action Buttons */}
                                <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.25rem' }}>
                                    <button
                                        type="button"
                                        onClick={handleReset}
                                        style={{
                                            flex: 1,
                                            padding: '0.75rem',
                                            borderRadius: '10px',
                                            backgroundColor: '#F1F5F9',
                                            border: '1px solid #CBD5E1',
                                            fontWeight: 700,
                                            fontSize: '0.875rem',
                                            color: '#475569',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Clear
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleProcessImport}
                                        disabled={saveDisabled}
                                        style={{
                                            flex: 2,
                                            padding: '0.75rem',
                                            borderRadius: '10px',
                                            backgroundColor: '#059669',
                                            color: '#FFFFFF',
                                            border: 'none',
                                            fontWeight: 700,
                                            fontSize: '0.875rem',
                                            cursor: saveDisabled ? 'not-allowed' : 'pointer',
                                            opacity: saveDisabled ? 0.65 : 1,
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: '0.5rem',
                                        }}
                                    >
                                        {isSubmitting ? (
                                            <>
                                                <RefreshCw size={16} className="animate-spin" />
                                                <span>Processing Import...</span>
                                            </>
                                        ) : (
                                            <>
                                                <CheckCircle2 size={16} />
                                                <span>Confirm & Save Commissions</span>
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                ) : (
                    /* Success / Result View */
                    <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                        <div style={{ width: '56px', height: '56px', borderRadius: '50%', backgroundColor: '#ECFDF5', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1rem' }}>
                            <CheckCircle2 size={32} color="#059669" />
                        </div>
                        <h4 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0F172A', margin: '0 0 0.5rem' }}>
                            Report processed
                        </h4>
                        <p style={{ fontSize: '0.875rem', color: '#64748B', maxWidth: '480px', margin: '0 auto 1.5rem' }}>
                            {importResult.message}
                        </p>
                        {importResult.duplicateCount > 0 && (
                            <p style={{ fontSize: '0.8125rem', color: '#475569' }}>
                                {importResult.duplicateCount} {importResult.duplicateCount === 1 ? 'row was' : 'rows were'} already recorded for this period. Additional credit for those rows was $0.00.
                            </p>
                        )}

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.875rem', marginBottom: '1.5rem' }}>
                            <div style={{ padding: '1rem', borderRadius: '12px', backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0' }}>
                                <span style={{ fontSize: '0.72rem', color: '#166534', fontWeight: 700, textTransform: 'uppercase' }}>
                                    Partner-Attributed
                                </span>
                                <div style={{ fontSize: '1.625rem', fontWeight: 900, color: '#15803D' }}>
                                    {importResult.attributedCount}
                                </div>
                            </div>
                            <div style={{ padding: '1rem', borderRadius: '12px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                                <span style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 700, textTransform: 'uppercase' }}>
                                    Platform Reports
                                </span>
                                <div style={{ fontSize: '1.625rem', fontWeight: 900, color: '#475569' }}>
                                    {importResult.unattributedCount}
                                </div>
                            </div>
                            <div style={{ padding: '1rem', borderRadius: '12px', backgroundColor: '#ECFEFF', border: '1px solid #A5F3FC' }}>
                                <span style={{ fontSize: '0.72rem', color: '#0891B2', fontWeight: 700, textTransform: 'uppercase' }}>
                                    New partner credit
                                </span>
                                <div style={{ fontSize: '1.625rem', fontWeight: 900, color: '#0891B2' }}>
                                    ${Number(importResult.totalCommissionImported || 0).toFixed(2)}
                                </div>
                            </div>
                        </div>

                        {/* Attribution Breakdown List */}
                        {resultRows.length > 0 && (
                            <div style={{ textAlign: 'left', marginBottom: '1.5rem', maxHeight: '180px', overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: '10px' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                                    <thead>
                                        <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#64748B' }}>
                                            <th style={{ padding: '0.5rem 0.75rem' }}>Recipient / Source</th>
                                            <th style={{ padding: '0.5rem 0.75rem' }}>Rate</th>
                                            <th style={{ padding: '0.5rem 0.75rem' }}>Amazon Fee</th>
                                            <th style={{ padding: '0.5rem 0.75rem' }}>New partner credit</th>
                                            <th style={{ padding: '0.5rem 0.75rem', textAlign: 'right' }}>New Owed Balance</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {resultRows.map((item, idx) => (
                                            <tr key={idx} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                                <td style={{ padding: '0.5rem 0.75rem', fontWeight: 700 }}>
                                                    {item.partnerName || 'Platform Report'}
                                                    {item.alreadyRecorded && <div style={{ fontWeight: 400 }}>Already recorded</div>}
                                                </td>
                                                <td style={{ padding: '0.5rem 0.75rem' }}>{item.status === 'attributed' ? item.commissionRate : '—'}</td>
                                                <td style={{ padding: '0.5rem 0.75rem' }}>${Number(item.rawCommission || 0).toFixed(2)}</td>
                                                <td style={{ padding: '0.5rem 0.75rem', fontWeight: 700, color: '#059669' }}>
                                                    ${Number(item.alreadyRecorded ? 0 : item.partnerEarned || 0).toFixed(2)}
                                                </td>
                                                <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontWeight: 700 }}>
                                                    {item.status === 'attributed' ? `$${Number(item.newCurrentlyOwed || 0).toFixed(2)}` : '—'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        <button
                            type="button"
                            onClick={handleClose}
                            style={{
                                width: '100%',
                                padding: '0.85rem',
                                borderRadius: '12px',
                                backgroundColor: '#0F172A',
                                color: '#FFFFFF',
                                border: 'none',
                                fontWeight: 700,
                                fontSize: '0.9375rem',
                                cursor: 'pointer',
                            }}
                        >
                            Done & Refresh Platform Reports
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
