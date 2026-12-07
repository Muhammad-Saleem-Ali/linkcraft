'use client';
import React, { useState } from 'react';
import { HelpCircle, MessageCircle, RefreshCw, Play } from 'lucide-react';
import { formatPkr } from '@/utils/currency';
import { authFetch } from '@/utils/auth';
import { usePageData } from '@/hooks/usePageData';
import ShowcaseCreatedModal from '@/components/ShowcaseCreatedModal';
function sumMetric(rows, field) {
    const values = rows.map(row => row[field]).filter(value => value != null);
    return values.length || !rows.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

function reportTotals(rows) {
    const pending = rows.some(row => row.conversionPending);
    function returnTotal(field) {
        if (rows.some(row => row[field] == null && row.returnedCount !== 0)) return null;
        return sumMetric(rows, field) ?? 0;
    }
    return {
        earningsTotal: pending ? null : sumMetric(rows, 'commissionAmount'),
        clicksTotal: sumMetric(rows, 'reportedClicks'),
        orderedTotal: sumMetric(rows, 'orderedCount'),
        shippedTotal: sumMetric(rows, 'shippedCount'),
        returnedTotal: sumMetric(rows, 'returnedCount'),
        returnedRevenue: returnTotal('returnedRevenueAmount'),
        returnedEarnings: returnTotal('returnedEarningsAmount'),
    };
}

function groupReports(reports, key) {
    const groups = new Map();
    for (const report of reports) {
        const value = report[key] || 'Unspecified';
        if (!groups.has(value)) groups.set(value, []);
        groups.get(value).push(report);
    }
    return [...groups].map(([label, rows]) => ({ label, ...reportTotals(rows) }));
}

const countryColors = ['#06B6D4', '#10B981', '#7C3AED', '#F59E0B', '#E11D48', '#2563EB', '#D946EF'];
function CountryBreakdown({ title, countries, field, total, money = false }) {
    const display = value => money ? formatPkr(value) : (value?.toLocaleString() ?? '—');
    const canShowShares = total > 0 && countries.every(row => row[field] != null && row[field] >= 0);
    const legend = [];
    let offset = 0;
    for (const [index, row] of countries.entries()) {
        const percent = canShowShares ? 100 * row[field] / total : 0;
        legend.push({ ...row, color: countryColors[index % countryColors.length], start: offset, percent });
        offset += percent;
    }
    return (
        <div className="ilearner-card" style={{ padding: '1.25rem' }}>
            <h4 style={{ margin: 0, fontSize: '0.9375rem' }}>{title}</h4>
            <div style={{ position: 'relative', height: '160px', display: 'grid', placeItems: 'center' }}>
                <svg width="140" height="140" viewBox="0 0 100 100" aria-hidden="true">
                    <circle cx="50" cy="50" r="45" fill="none" stroke="#F1F5F9" strokeWidth="7"/>
                    {canShowShares && legend.map(row => (
                        <circle key={row.label} cx="50" cy="50" r="45" pathLength="100" transform="rotate(-90 50 50)"
                            fill="none" strokeWidth="7" stroke={row.color}
                            strokeDasharray={`${row.percent} ${100 - row.percent}`} strokeDashoffset={-row.start}/>
                    ))}
                </svg>
                <strong style={{ position: 'absolute', background: 'white', padding: '0 0.25rem' }}>{display(total)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap', fontSize: '0.8125rem' }}>
                {legend.map(row => <span key={row.label}><b style={{ color: row.color }}>■</b> {row.label} · {display(row[field])}</span>)}
            </div>
        </div>
    );
}

export default function EarningsSection({ showToast }) {
    const currentMonthLabel = new Date().toLocaleString('en-US', { month: 'short', year: 'numeric' });
    const prevDate = new Date();
    prevDate.setDate(1);
    prevDate.setMonth(prevDate.getMonth() - 1);
    const lastMonthLabel = prevDate.toLocaleString('en-US', { month: 'short', year: 'numeric' });

    const [productUrl, setProductUrl] = useState('');
    const [activeMonthFilter, setActiveMonthFilter] = useState('all');
    const [selectedMonth, setSelectedMonth] = useState('All months');
    const [selectedCountry, setSelectedCountry] = useState('All countries');
    const [availableMonths, setAvailableMonths] = useState([]);
    const [availableCountries, setAvailableCountries] = useState([]);
    const [showHistory, setShowHistory] = useState(true);
    const [isCreating, setIsCreating] = useState(false);
    const [createdLinkModal, setCreatedLinkModal] = useState(null);
    const [reports, setReports] = useState([]);
    const [isLoadingReports, setIsLoadingReports] = useState(false);
    const fetchEarnings = React.useCallback(async (signal) => {
        try {
            setIsLoadingReports(true);
            const res = await authFetch(`/api/dashboard/earnings?month=${encodeURIComponent(selectedMonth)}&country=${encodeURIComponent(selectedCountry)}`, { signal });
            const data = await res.json();
            if (data.success && Array.isArray(data.reports)) {
                setReports(data.reports);
                setAvailableCountries(data.availableCountries || []);
                if (Array.isArray(data.availableMonths)) {
                    setAvailableMonths(data.availableMonths);
                }
            }
            else {
                setReports([]);
            }
        }
        catch (err) {
            if (signal.aborted) return;
            console.error('Error fetching earnings:', err);
            setReports([]);
        }
        finally {
            if (!signal.aborted) setIsLoadingReports(false);
        }
    }, [selectedMonth, selectedCountry]);
    const refreshEarnings = usePageData(fetchEarnings);
    const handleCreateLink = async (e) => {
        e.preventDefault();
        if (!productUrl.trim() || isCreating)
            return;
        setIsCreating(true);
        try {
            const res = await authFetch('/api/links', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ destinationUrl: productUrl.trim() }),
            });
            const data = await res.json();
            if (data.success && data.link) {
                setCreatedLinkModal(data.link);
                showToast(`Created tracking link for: ${data.link.name}!`);
                setProductUrl('');
                refreshEarnings();
            }
            else {
                showToast(data.error || 'Failed to generate link');
            }
        }
        catch {
            showToast('Error connecting to link generator API');
        }
        finally {
            setIsCreating(false);
        }
    };
    const dynamicData = reportTotals(reports);
    const countries = groupReports(reports, 'country').sort((a, b) => a.label.localeCompare(b.label));
    const months = groupReports(reports, 'month');
    const conversionPending = reports.some(row => row.conversionPending);
    const history = reports.map(row => ({
        id: row.id,
        label: row.month + ' · ' + row.productName,
        amount: formatPkr(row.commissionAmount),
        isPositive: row.commissionAmount >= 0,
    }));
    return (<div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', paddingBottom: '3rem' }}>
      
      {/* 1. Breadcrumb */}
      <div style={{ fontSize: '0.875rem', color: '#6B7280', display: 'flex', alignItems: 'center', gap: '0.375rem', fontWeight: 500 }}>
        <span style={{ color: '#9CA3AF' }}>Home</span>
        <span>›</span>
        <span style={{ color: '#9CA3AF' }}>Dashboard</span>
        <span>›</span>
        <span style={{ color: '#1E1B4B', fontWeight: 700 }}>Earnings</span>
      </div>

      {/* 2. Create Link Input Card */}
      <div className="ilearner-card" style={{ padding: '1.25rem 1.5rem' }}>
        <form onSubmit={handleCreateLink} className="create-link-form responsive-flex-column" style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          <input type="text" placeholder="Paste any Amazon product URL or ASIN (e.g. https://www.amazon.com/dp/...)" value={productUrl} onChange={(e) => setProductUrl(e.target.value)} className="input-field" style={{ borderRadius: '12px', fontSize: '0.9375rem', flex: 1 }}/>
          <button type="submit" disabled={isCreating} className="btn-purple" style={{ whiteSpace: 'nowrap', borderRadius: '12px' }}>
            {isCreating ? 'Generating...' : 'Create link'}
          </button>
        </form>

        <div style={{ marginTop: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.375rem', fontSize: '0.875rem' }}>
          <span style={{ color: '#6B7280' }}>or</span>
          <button onClick={() => showToast('Opening WhatsApp link generator...')} style={{
            background: 'none',
            border: 'none',
            color: '#10B981',
            fontWeight: 600,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.375rem',
            cursor: 'pointer',
        }}>
            <MessageCircle size={16} fill="#10B981" color="#FFFFFF"/>
            <span>create via WhatsApp</span>
          </button>
          <HelpCircle size={14} color="#9CA3AF" style={{ cursor: 'pointer' }}/>
        </div>
      </div>

      <section className="ilearner-card" style={{ padding: '1.5rem' }}>
        <h3 style={{ margin: 0, fontSize: '1rem' }}>Reported earnings · {selectedMonth}</h3>
        <strong style={{ display: 'block', fontSize: '2.25rem', color: '#059669' }}>{formatPkr(dynamicData.earningsTotal)}</strong>
        {conversionPending && <p role="status">Some earlier reports are awaiting PKR conversion. Your administrator can re-import the original files to convert them at the upload-day rate.</p>}
        {months.length > 1 && <ul style={{ listStyle: 'none', padding: 0 }}>{months.map(row => (
          <li key={row.label} style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{row.label}</span><span>{formatPkr(row.earningsTotal)}</span>
          </li>
        ))}</ul>}
      </section>

      {/* 4. Earnings Filters & Info Card */}
      <div className="ilearner-card" style={{ padding: '1.5rem' }}>
        <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1E1B4B' }}>Earnings</h3>
        <p style={{ fontSize: '0.8438rem', color: '#6B7280', marginBottom: '1rem' }}>
          Select a month or country to filter
        </p>

        {/* Filter buttons bar */}
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1.25rem' }}>
          <button onClick={() => {
            setActiveMonthFilter('all');
            setSelectedMonth('All months');
        }} style={{
            padding: '0.5rem 1rem',
            borderRadius: '10px',
            border: 'none',
            backgroundColor: activeMonthFilter === 'all' ? '#7C00FF' : '#F3F4F6',
            color: activeMonthFilter === 'all' ? '#FFFFFF' : '#4B5563',
            fontWeight: 700,
            fontSize: '0.875rem',
            cursor: 'pointer',
        }}>
            All time
          </button>
          <button onClick={() => {
            setActiveMonthFilter('this');
            setSelectedMonth(currentMonthLabel);
        }} style={{
            padding: '0.5rem 1rem',
            borderRadius: '10px',
            border: 'none',
            backgroundColor: activeMonthFilter === 'this' ? '#7C00FF' : '#F3F4F6',
            color: activeMonthFilter === 'this' ? '#FFFFFF' : '#4B5563',
            fontWeight: 700,
            fontSize: '0.875rem',
            cursor: 'pointer',
        }}>
            This month
          </button>
          <button onClick={() => {
            setActiveMonthFilter('last');
            setSelectedMonth(lastMonthLabel);
        }} style={{
            padding: '0.5rem 1rem',
            borderRadius: '10px',
            border: 'none',
            backgroundColor: activeMonthFilter === 'last' ? '#7C00FF' : '#F3F4F6',
            color: activeMonthFilter === 'last' ? '#FFFFFF' : '#4B5563',
            fontWeight: 700,
            fontSize: '0.875rem',
            cursor: 'pointer',
        }}>
            Last month
          </button>

          <div style={{ position: 'relative' }}>
            <select value={selectedMonth} onChange={(e) => {
            const val = e.target.value;
            setSelectedMonth(val);
            if (val === 'All months') {
                setActiveMonthFilter('all');
            }
            else if (val === lastMonthLabel) {
                setActiveMonthFilter('last');
            }
            else if (val === currentMonthLabel) {
                setActiveMonthFilter('this');
            }
            else {
                setActiveMonthFilter('custom');
            }
        }} style={{
            padding: '0.5rem 1rem',
            borderRadius: '10px',
            border: '1px solid #E2E8F0',
            backgroundColor: '#FFFFFF',
            fontSize: '0.875rem',
            fontWeight: 700,
            color: '#0F172A',
            cursor: 'pointer',
            outline: 'none',
        }}>
              <option value="All months">All months</option>
              {Array.from(new Set([currentMonthLabel, lastMonthLabel, ...availableMonths])).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          <select value={selectedCountry} onChange={(e) => setSelectedCountry(e.target.value)} className="input-field" style={{ width: 'auto', padding: '0.5rem 0.875rem', fontSize: '0.875rem', borderRadius: '10px' }}>
            <option value="All countries">All countries</option>
            {availableCountries.map(country => <option key={country} value={country}>{country}</option>)}
          </select>

          <button aria-label="Refresh earnings" aria-busy={isLoadingReports} disabled={isLoadingReports} onClick={refreshEarnings} style={{
            width: '36px',
            height: '36px',
            borderRadius: '10px',
            border: '1px solid #E5E7EB',
            backgroundColor: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
        }}>
            <RefreshCw size={15} color="#6B7280"/>
          </button>

          <div style={{
            width: '36px',
            height: '36px',
            borderRadius: '50%',
            backgroundColor: '#F3E8FF',
            color: '#7C00FF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 800,
            fontSize: '0.875rem',
            cursor: 'pointer',
        }}>
            i
          </div>
        </div>

        {/* Info Box */}
        <div style={{
            padding: '1.25rem',
            borderRadius: '14px',
            backgroundColor: '#F0F9FF',
            border: '1px solid #BAE6FD',
            display: 'flex',
            gap: '1rem',
            marginBottom: '1.5rem',
        }}>
          <div style={{
            width: '32px',
            height: '32px',
            borderRadius: '8px',
            backgroundColor: '#0284C7',
            color: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 800,
            fontSize: '1rem',
            flexShrink: 0,
        }}>
            i
          </div>

          <div style={{ fontSize: '0.8438rem', color: '#0369A1' }}>
            <h4 style={{ fontSize: '0.9375rem', fontWeight: 800, color: '#0C4A6E', marginBottom: '0.375rem' }}>
              How your earnings are tracked
            </h4>
            <ul style={{ paddingLeft: '1rem', display: 'flex', flexDirection: 'column', gap: '0.25rem', lineHeight: 1.5 }}>
              <li><strong>Ordered</strong> = Someone clicked your link and bought it</li>
              <li><strong>Shipped</strong> = Amazon sent the item (you earn commission when this happens)</li>
              <li><strong>Returns</strong> = Customer returned it (commission is deducted)</li>
            </ul>
            <p style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: '#0284C7' }}>
              Earnings update when an Amazon report is imported.
            </p>
          </div>
        </div>

        {/* Donut Charts Grid */}
        <div className="responsive-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem' }}>
          <CountryBreakdown title="Your earnings by country" countries={countries} field="earningsTotal" total={dynamicData.earningsTotal} money/>
          <CountryBreakdown title="Amazon-reported clicks by country" countries={countries} field="clicksTotal" total={dynamicData.clicksTotal}/>
        </div>
      </div>

      {/* 5. Six Metric Cards Grid (Dynamic) */}
      <div className="responsive-grid-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
        <div className="ilearner-card">
          <span style={{ fontSize: '0.8125rem', color: '#64748B', fontWeight: 600 }}>Your Earnings</span>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#06B6D4', margin: '0.25rem 0' }}>
            {formatPkr(dynamicData.earningsTotal)}
          </div>
          <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Commission credited to your account</span>
        </div>

        <div className="ilearner-card">
          <span style={{ fontSize: '0.8125rem', color: '#64748B', fontWeight: 600 }}>Clicks</span>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#0EA5E9', margin: '0.25rem 0' }}>
            {dynamicData.clicksTotal?.toLocaleString() ?? '—'}
          </div>
          <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>
            {reports.some(row => row.reportedClicks == null) ? 'Only reports that include a click count contribute to this total.' : 'Amazon-reported clicks on your links'}
          </span>
        </div>

        <div className="ilearner-card">
          <span style={{ fontSize: '0.8125rem', color: '#64748B', fontWeight: 600 }}>Ordered</span>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#10B981', margin: '0.25rem 0' }}>
            {dynamicData.orderedTotal ?? '—'}
          </div>
          <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Purchases from your links</span>
        </div>

        <div className="ilearner-card">
          <span style={{ fontSize: '0.8125rem', color: '#64748B', fontWeight: 600 }}>Shipped</span>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#F59E0B', margin: '0.25rem 0' }}>
            {dynamicData.shippedTotal ?? '—'}
          </div>
          <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>You earn when items ship</span>
        </div>

        <div className="ilearner-card">
          <span style={{ fontSize: '0.8125rem', color: '#64748B', fontWeight: 600 }}>Returned</span>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#EF4444', margin: '0.25rem 0' }}>
            {dynamicData.returnedTotal ?? '—'}
          </div>
          <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Items customers returned</span>
        </div>

        <div className="ilearner-card">
          <span style={{ fontSize: '0.8125rem', color: '#64748B', fontWeight: 600 }}>Returned sales</span>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#EF4444', margin: '0.25rem 0' }}>
            {formatPkr(dynamicData.returnedRevenue)}
          </div>
          <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Sales value of items returned</span>
        </div>

        <div className="ilearner-card">
          <span style={{ fontSize: '0.8125rem', color: '#64748B', fontWeight: 600 }}>Commission reversed</span>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#EF4444', margin: '0.25rem 0' }}>
            {formatPkr(dynamicData.returnedEarnings)}
          </div>
          <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Amazon commission deducted for returned items</span>
        </div>
      </div>

      {/* 6. Earnings Details & Returns Tables */}
      <div className="ilearner-card" style={{ padding: '1.5rem' }}>
        <h3 style={{ fontSize: '1.125rem', fontWeight: 800, color: '#1E1B4B' }}>Earnings Details</h3>
        <p style={{ fontSize: '0.8125rem', color: '#6B7280', margin: '0.375rem 0 1rem' }}>
          Amounts are in Pakistani rupees. A dash means the report did not supply a value or its conversion is pending.
        </p>

        <div style={{ overflowX: 'auto', marginBottom: '2rem' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.8438rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #E5E7EB', color: '#6B7280', fontSize: '0.75rem', textTransform: 'uppercase' }}>
                <th style={{ padding: '0.75rem 0.5rem' }}>Product</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Shipped sales</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Amazon earnings</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Your Cut</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Ordered</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Shipped</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Status</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Country</th>
              </tr>
            </thead>
            <tbody>
              {reports.length === 0 ? (<tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '2.5rem', color: '#6B7280' }}>
                    <div style={{ fontWeight: 600, fontSize: '0.9375rem', color: '#1E1B4B', marginBottom: '0.25rem' }}>No earnings details available</div>
                    <div style={{ fontSize: '0.8125rem', color: '#64748B' }}>Sales and commission entries will appear here once items purchased via your links are shipped.</div>
                  </td>
                </tr>) : (reports.map((r) => (<tr key={r.id} style={{ borderBottom: '1px solid #F3F4F6' }}>
                    <td style={{ padding: '0.875rem 0.5rem', fontWeight: 600 }}>{r.productName}</td>
                    <td style={{ padding: '0.875rem 0.5rem', fontWeight: 600 }}>{formatPkr(r.revenueAmount)}</td>
                    <td style={{ padding: '0.875rem 0.5rem', fontWeight: 600 }}>{formatPkr(r.grossEarningsAmount)}</td>
                    <td style={{ padding: '0.875rem 0.5rem', fontWeight: 600 }}>{formatPkr(r.commissionAmount)}</td>
                    <td style={{ padding: '0.875rem 0.5rem' }}>{r.orderedCount ?? '—'}</td>
                    <td style={{ padding: '0.875rem 0.5rem' }}>{r.shippedCount ?? '—'}</td>
                    <td style={{ padding: '0.875rem 0.5rem', color: '#00C875', fontWeight: 600 }}>✓ {r.status || 'Active'}</td>
                    <td style={{ padding: '0.875rem 0.5rem' }}>{r.country}</td>
                  </tr>)))}
            </tbody>
          </table>
        </div>

        <h4 style={{ fontSize: '1rem', fontWeight: 800, color: '#1E1B4B' }}>Returns by country</h4>
        <p style={{ fontSize: '0.8125rem', color: '#6B7280', margin: '0.25rem 0 1rem' }}>
          Returned items, their sales value and the commission Amazon deducted.
        </p>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.8438rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #E5E7EB', color: '#6B7280', fontSize: '0.75rem', textTransform: 'uppercase' }}>
                <th style={{ padding: '0.75rem 0.5rem' }}>Country</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Returned</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Returned sales</th>
                <th style={{ padding: '0.75rem 0.5rem' }}>Commission reversed</th>
              </tr>
            </thead>
            <tbody>
              {dynamicData.returnedTotal === 0 ? (<tr>
                  <td colSpan={4} style={{ textAlign: 'center', padding: '1.75rem', color: '#6B7280' }}>
                    No returns recorded for this period.
                  </td>
                </tr>) : (<>
                  {countries.filter(row => row.returnedTotal !== 0 || row.returnedRevenue || row.returnedEarnings).map(row => (
                    <tr key={row.label} style={{ borderBottom: '1px solid #F3F4F6' }}>
                      <td style={{ padding: '0.75rem 0.5rem' }}>{row.label}</td>
                      <td style={{ padding: '0.75rem 0.5rem' }}>{row.returnedTotal ?? '—'}</td>
                      <td style={{ padding: '0.75rem 0.5rem', color: '#EF4444' }}>{formatPkr(row.returnedRevenue)}</td>
                      <td style={{ padding: '0.75rem 0.5rem', color: '#EF4444' }}>{formatPkr(row.returnedEarnings)}</td>
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 800 }}>
                    <td style={{ padding: '0.75rem 0.5rem' }}>Total</td>
                    <td style={{ padding: '0.75rem 0.5rem' }}>{dynamicData.returnedTotal ?? '—'}</td>
                    <td style={{ padding: '0.75rem 0.5rem', color: '#EF4444' }}>{formatPkr(dynamicData.returnedRevenue)}</td>
                    <td style={{ padding: '0.75rem 0.5rem', color: '#EF4444' }}>{formatPkr(dynamicData.returnedEarnings)}</td>
                  </tr>
                </>)}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7. Earnings History Accordion Card */}
      <div className="ilearner-card" style={{ padding: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
          <div>
            <h3 style={{ fontSize: '1.125rem', fontWeight: 800, color: '#1E1B4B' }}>Earnings history</h3>
            <p style={{ fontSize: '0.8125rem', color: '#6B7280' }}>
              Commission credited by reporting period
            </p>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <button onClick={() => setShowHistory(!showHistory)} style={{
            padding: '0.375rem 0.875rem',
            borderRadius: '8px',
            border: '1px solid #E5E7EB',
            backgroundColor: '#FFFFFF',
            fontSize: '0.8125rem',
            fontWeight: 600,
            color: '#4B5563',
            cursor: 'pointer',
        }}>
              {showHistory ? 'Hide' : 'Show ▾'}
            </button>
          </div>
        </div>

        {showHistory && (<div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>


            {history.length === 0 ? (<div style={{ textAlign: 'center', padding: '2rem 1rem', color: '#6B7280' }}>
                No earnings reports for this period.
              </div>) : (history.map(item => (<div key={item.id} style={{
                    padding: '0.875rem 1rem',
                    borderRadius: '10px',
                    backgroundColor: '#F9FAFB',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '0.875rem',
                    fontWeight: 600,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', color: '#374151' }}>
                    <Play size={10} fill="#9CA3AF" color="#9CA3AF"/>
                    <span>{item.label}</span>
                  </div>
                  <span style={{ color: item.isPositive ? '#00C875' : '#EF4444', fontWeight: 800 }}>
                    {item.amount}
                  </span>
                </div>)))}
          </div>)}
      </div>



      {/* Showcase Web Page Created Modal via Portal */}
      <ShowcaseCreatedModal
        isOpen={Boolean(createdLinkModal)}
        onClose={() => setCreatedLinkModal(null)}
        link={createdLinkModal}
        showToast={showToast}
      />

      {/* Footer */}
      <footer style={{ marginTop: '2rem', padding: '1.5rem 0', textAlign: 'center', color: '#9CA3AF', fontSize: '0.8125rem', borderTop: '1px solid #E5E7EB' }}>
        © 2026 LinkCraft. All rights reserved.
      </footer>
    </div>);
}
