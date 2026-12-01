'use client';
import React, { useState } from 'react';
import {
  Tag,
  Plus,
  Edit3,
  Trash2,
  Copy,
  Check,
  Globe,
  Sparkles,
  Search,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  CheckCircle,
  X,
  Play
} from 'lucide-react';
import { authFetch } from '@/utils/auth';

const PRESET_COUNTRIES = [
  { code: 'JP', name: 'Japan', flag: '🇯🇵', domain: 'www.amazon.co.jp', curr: 'JPY', symbol: '¥', tag: 'yourtag-jp-21' },
  { code: 'AU', name: 'Australia', flag: '🇦🇺', domain: 'www.amazon.com.au', curr: 'AUD', symbol: 'A$', tag: 'yourtag-au-21' },
  { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪', domain: 'www.amazon.ae', curr: 'AED', symbol: 'AED', tag: 'yourtag-ae-21' },
  { code: 'SA', name: 'Saudi Arabia', flag: '🇸🇦', domain: 'www.amazon.sa', curr: 'SAR', symbol: 'SAR', tag: 'yourtag-sa-21' },
  { code: 'SG', name: 'Singapore', flag: '🇸🇬', domain: 'www.amazon.sg', curr: 'SGD', symbol: 'S$', tag: 'yourtag-sg-21' },
  { code: 'NL', name: 'Netherlands', flag: '🇳🇱', domain: 'www.amazon.nl', curr: 'EUR', symbol: '€', tag: 'yourtag-nl-21' },
  { code: 'PL', name: 'Poland', flag: '🇵🇱', domain: 'www.amazon.pl', curr: 'PLN', symbol: 'zł', tag: 'yourtag-pl-21' },
  { code: 'SE', name: 'Sweden', flag: '🇸🇪', domain: 'www.amazon.se', curr: 'SEK', symbol: 'kr', tag: 'yourtag-se-21' },
  { code: 'MX', name: 'Mexico', flag: '🇲🇽', domain: 'www.amazon.com.mx', curr: 'MXN', symbol: 'MX$', tag: 'yourtag-mx-21' },
  { code: 'BR', name: 'Brazil', flag: '🇧🇷', domain: 'www.amazon.com.br', curr: 'BRL', symbol: 'R$', tag: 'yourtag-br-21' },
  { code: 'IN', name: 'India', flag: '🇮🇳', domain: 'www.amazon.in', curr: 'INR', symbol: '₹', tag: 'yourtag-in-21' },
];

export default function AdminTagsTab({ tags = [], onRefresh, showToast }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState(null);

  // Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingTag, setEditingTag] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // New Tag Form State
  const [formData, setFormData] = useState({
    countryCode: '',
    countryName: '',
    flag: '🌐',
    domain: '',
    tag: '',
    currencySymbol: '$',
    currencyCode: 'USD',
    defaultPrice: '$29.99',
    defaultOriginalPrice: '$39.99',
    isActive: true,
    isPrimary: false,
  });

  // Tester State
  const [testUrl, setTestUrl] = useState('');
  const [testResult, setTestResult] = useState(null);
  const [testLoading, setTestLoading] = useState(false);

  const copyToClipboard = (text, id) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    showToast('Tag copied to clipboard!');
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleOpenAddModal = () => {
    setFormData({
      countryCode: '',
      countryName: '',
      flag: '🌐',
      domain: '',
      tag: '',
      currencySymbol: '$',
      currencyCode: 'USD',
      defaultPrice: '$29.99',
      defaultOriginalPrice: '$39.99',
      isActive: true,
      isPrimary: false,
    });
    setIsAddModalOpen(true);
  };

  const applyPreset = (preset) => {
    setFormData((prev) => ({
      ...prev,
      countryCode: preset.code,
      countryName: preset.name,
      flag: preset.flag,
      domain: preset.domain,
      currencyCode: preset.curr,
      currencySymbol: preset.symbol,
      tag: preset.tag,
    }));
  };

  const handleCreateTag = async (e) => {
    e.preventDefault();
    if (!formData.countryCode || !formData.countryName || !formData.domain || !formData.tag) {
      showToast('Please fill all required fields (Country Code, Name, Domain, and Tag)');
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await authFetch('/api/admin/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || 'Amazon tag added successfully!');
        setIsAddModalOpen(false);
        if (onRefresh) onRefresh();
      } else {
        showToast(data.error || 'Failed to add Amazon tag');
      }
    } catch (err) {
      console.error('Error creating Amazon tag:', err);
      showToast('Error adding Amazon tag');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateTag = async (e) => {
    e.preventDefault();
    if (!editingTag || !editingTag.tag) {
      showToast('Tracking tag value cannot be empty');
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await authFetch(`/api/admin/tags/${editingTag.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingTag),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || 'Amazon tag updated successfully!');
        setEditingTag(null);
        if (onRefresh) onRefresh();
      } else {
        showToast(data.error || 'Failed to update Amazon tag');
      }
    } catch (err) {
      console.error('Error updating Amazon tag:', err);
      showToast('Error updating Amazon tag');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (tagItem) => {
    try {
      const res = await authFetch(`/api/admin/tags/${tagItem.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !tagItem.isActive }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(`${tagItem.countryName} is now ${!tagItem.isActive ? 'Active' : 'Disabled'}`);
        if (onRefresh) onRefresh();
      } else {
        showToast(data.error || 'Failed to toggle status');
      }
    } catch (err) {
      console.error(err);
      showToast('Error updating tag status');
    }
  };

  const handleDeleteTag = async (tagItem) => {
    if (tagItem.isPrimary) {
      showToast('Cannot delete the primary master marketplace (US)');
      return;
    }
    if (!window.confirm(`Are you sure you want to delete the Amazon tag for ${tagItem.countryName} (${tagItem.countryCode})?`)) {
      return;
    }
    try {
      const res = await authFetch(`/api/admin/tags/${tagItem.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || 'Amazon tag deleted successfully');
        if (onRefresh) onRefresh();
      } else {
        showToast(data.error || 'Failed to delete Amazon tag');
      }
    } catch (err) {
      console.error('Error deleting Amazon tag:', err);
      showToast('Error deleting Amazon tag');
    }
  };

  const handleTestUrl = async (e) => {
    e.preventDefault();
    if (!testUrl.trim()) return;
    setTestLoading(true);
    setTestResult(null);
    try {
      const res = await authFetch('/api/admin/tags/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: testUrl.trim() }),
      });
      const data = await res.json();
      if (data.success) {
        setTestResult(data);
      } else {
        showToast(data.error || 'Test failed');
      }
    } catch (err) {
      console.error('Test tag error:', err);
      showToast('Failed to test Amazon URL');
    } finally {
      setTestLoading(false);
    }
  };

  const filteredTags = tags.filter((t) => {
    const q = searchQuery.toLowerCase();
    return (
      t.countryName.toLowerCase().includes(q) ||
      t.countryCode.toLowerCase().includes(q) ||
      t.domain.toLowerCase().includes(q) ||
      t.tag.toLowerCase().includes(q)
    );
  });

  const activeCount = tags.filter((t) => t.isActive).length;
  const primaryTag = tags.find((t) => t.isPrimary)?.tag || tags[0]?.tag || 'hk80c-20';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      
      {/* Top Overview Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.25rem' }}>
        
        {/* Card 1: Active Tags */}
        <div className="ilearner-card" style={{ padding: '1.25rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '14px', backgroundColor: '#ECFEFF', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0891B2', flexShrink: 0 }}>
            <Tag size={24} />
          </div>
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Configured Marketplaces
            </div>
            <div style={{ fontSize: '1.625rem', fontWeight: 800, color: '#0F172A', lineHeight: 1.2 }}>
              {activeCount} <span style={{ fontSize: '0.875rem', fontWeight: 600, color: '#64748B' }}>/ {tags.length} Active</span>
            </div>
          </div>
        </div>

        {/* Card 2: Primary Tag */}
        <div className="ilearner-card" style={{ padding: '1.25rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '14px', backgroundColor: '#FEF3C7', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#D97706', flexShrink: 0 }}>
            <Sparkles size={24} />
          </div>
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Master Store Tag (US)
            </div>
            <div style={{ fontSize: '1.375rem', fontWeight: 800, color: '#0F172A', fontFamily: 'monospace', lineHeight: 1.2 }}>
              {primaryTag}
            </div>
          </div>
        </div>

        {/* Card 3: Live Database Management */}
        <div className="ilearner-card" style={{ padding: '1.25rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '14px', backgroundColor: '#ECFDF5', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#059669', flexShrink: 0 }}>
            <ShieldCheck size={24} />
          </div>
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#059669', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <CheckCircle size={13} /> Live Database Managed
            </div>
            <div style={{ fontSize: '0.8125rem', color: '#64748B', marginTop: '0.125rem' }}>
              Zero Vercel env redeploy needed when adding or updating tags
            </div>
          </div>
        </div>
      </div>

      {/* Main Tag Management Panel */}
      <div className="ilearner-card" style={{ padding: '1.75rem' }}>
        
        {/* Header & Actions Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.5rem' }}>
          <div>
            <h3 style={{ fontSize: '1.1875rem', fontWeight: 800, color: '#0F172A', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span>Amazon Associate Regional Tracking Tags</span>
            </h3>
            <p style={{ fontSize: '0.8125rem', color: '#64748B', margin: '0.25rem 0 0 0' }}>
              Update tags or add new country stores. Changes take effect across LinkCraft instantly without editing environment variables.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            {/* Search Filter */}
            <div style={{ position: 'relative', width: '240px' }}>
              <Search size={15} color="#94A3B8" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                placeholder="Search country or tag..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="input-field"
                style={{ paddingLeft: '2.125rem', padding: '0.45rem 0.75rem', fontSize: '0.8125rem' }}
              />
            </div>

            {/* Refresh Button */}
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.375rem',
                  padding: '0.5rem 0.875rem',
                  borderRadius: '10px',
                  backgroundColor: '#F8FAFC',
                  color: '#475569',
                  border: '1px solid #E2E8F0',
                  fontWeight: 600,
                  fontSize: '0.8125rem',
                  cursor: 'pointer',
                }}
              >
                <RefreshCw size={14} />
                <span>Refresh</span>
              </button>
            )}

            {/* Add New Tag Button */}
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="btn-teal"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '0.55rem 1rem',
                borderRadius: '10px',
                fontWeight: 700,
                fontSize: '0.8438rem',
              }}
            >
              <Plus size={16} />
              <span>Add New Tag</span>
            </button>
          </div>
        </div>

        {/* Tags Table */}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.8438rem' }}>
            <thead>
              <tr style={{ borderBottom: '1.5px solid #E2E8F0', color: '#64748B', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <th style={{ padding: '0.875rem 0.75rem', fontWeight: 700 }}>Country & Marketplace</th>
                <th style={{ padding: '0.875rem 0.75rem', fontWeight: 700 }}>Domain</th>
                <th style={{ padding: '0.875rem 0.75rem', fontWeight: 700 }}>Associate Tracking ID</th>
                <th style={{ padding: '0.875rem 0.75rem', fontWeight: 700, textAlign: 'center' }}>Currency</th>
                <th style={{ padding: '0.875rem 0.75rem', fontWeight: 700, textAlign: 'center' }}>Status</th>
                <th style={{ padding: '0.875rem 0.75rem', fontWeight: 700, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTags.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: '3rem 1rem', color: '#64748B' }}>
                    <div style={{ fontSize: '1.75rem', marginBottom: '0.5rem' }}>🏷️</div>
                    <div style={{ fontWeight: 700, fontSize: '0.9375rem', color: '#0F172A', marginBottom: '0.25rem' }}>
                      No Amazon Tags Found
                    </div>
                    <div style={{ fontSize: '0.8125rem' }}>
                      Click <strong>Add New Tag</strong> above to register your first regional tracking tag.
                    </div>
                  </td>
                </tr>
              ) : (
                filteredTags.map((item, idx) => (
                  <tr
                    key={item.id || idx}
                    style={{
                      borderBottom: '1px solid #F1F5F9',
                      backgroundColor: idx % 2 === 1 ? '#F8FAFC' : 'transparent',
                    }}
                  >
                    {/* Country & Code */}
                    <td style={{ padding: '0.875rem 0.75rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <span style={{ fontSize: '1.5rem', lineHeight: 1 }}>{item.flag || '🌐'}</span>
                        <div>
                          <div style={{ fontWeight: 700, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                            <span>{item.countryName}</span>
                            {item.isPrimary && (
                              <span style={{ fontSize: '0.6875rem', backgroundColor: '#FEF3C7', color: '#D97706', padding: '0.1rem 0.4rem', borderRadius: '6px', fontWeight: 800 }}>
                                Primary Master
                              </span>
                            )}
                          </div>
                          <span style={{ fontSize: '0.75rem', color: '#64748B', fontFamily: 'monospace' }}>
                            Code: {item.countryCode}
                          </span>
                        </div>
                      </div>
                    </td>

                    {/* Domain */}
                    <td style={{ padding: '0.875rem 0.75rem' }}>
                      <a
                        href={`https://${item.domain}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          color: '#0284C7',
                          fontWeight: 600,
                          textDecoration: 'none',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem',
                          fontFamily: 'monospace',
                          fontSize: '0.8125rem',
                        }}
                      >
                        <span>{item.domain}</span>
                        <ExternalLink size={12} />
                      </a>
                    </td>

                    {/* Tracking Tag Badge with Copy */}
                    <td style={{ padding: '0.875rem 0.75rem' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', padding: '0.3rem 0.65rem', borderRadius: '8px' }}>
                        <span style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F172A', fontSize: '0.875rem' }}>
                          {item.tag}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(item.tag, item.id)}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: copiedId === item.id ? '#10B981' : '#64748B',
                            display: 'flex',
                            alignItems: 'center',
                            padding: '2px',
                          }}
                          title="Copy Tag"
                        >
                          {copiedId === item.id ? <Check size={14} /> : <Copy size={14} />}
                        </button>
                      </div>
                    </td>

                    {/* Currency */}
                    <td style={{ padding: '0.875rem 0.75rem', textAlign: 'center' }}>
                      <span style={{ fontWeight: 700, color: '#334155' }}>{item.currencySymbol}</span>
                      <span style={{ fontSize: '0.75rem', color: '#64748B', marginLeft: '0.25rem' }}>({item.currencyCode})</span>
                    </td>

                    {/* Status Badge */}
                    <td style={{ padding: '0.875rem 0.75rem', textAlign: 'center' }}>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(item)}
                        style={{
                          padding: '0.25rem 0.625rem',
                          borderRadius: '99px',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: item.isActive ? '1px solid #A7F3D0' : '1px solid #E2E8F0',
                          backgroundColor: item.isActive ? '#ECFDF5' : '#F1F5F9',
                          color: item.isActive ? '#059669' : '#64748B',
                          transition: 'all 0.15s',
                        }}
                        title="Click to toggle active status"
                      >
                        {item.isActive ? '● Active' : '○ Disabled'}
                      </button>
                    </td>

                    {/* Actions */}
                    <td style={{ padding: '0.875rem 0.75rem', textAlign: 'right' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.5rem' }}>
                        {/* Edit Button */}
                        <button
                          type="button"
                          onClick={() => setEditingTag({ ...item })}
                          style={{
                            padding: '0.35rem 0.75rem',
                            borderRadius: '8px',
                            backgroundColor: '#ECFEFF',
                            color: '#0891B2',
                            border: '1px solid #CFFAFE',
                            fontWeight: 700,
                            fontSize: '0.75rem',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                          }}
                        >
                          <Edit3 size={13} />
                          <span>Edit</span>
                        </button>

                        {/* Delete Button (disabled on primary US store) */}
                        {!item.isPrimary && (
                          <button
                            type="button"
                            onClick={() => handleDeleteTag(item)}
                            style={{
                              padding: '0.35rem 0.6rem',
                              borderRadius: '8px',
                              backgroundColor: '#FEF2F2',
                              color: '#DC2626',
                              border: '1px solid #FEE2E2',
                              fontWeight: 700,
                              fontSize: '0.75rem',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                            }}
                            title="Delete Tag"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live URL & Tag Resolution Tester Box */}
      <div className="ilearner-card" style={{ padding: '1.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', marginBottom: '0.75rem' }}>
          <div style={{ padding: '0.4rem', borderRadius: '8px', backgroundColor: '#F0FDF4', color: '#16A34A' }}>
            <Play size={18} />
          </div>
          <h4 style={{ fontSize: '1rem', fontWeight: 800, color: '#0F172A', margin: 0 }}>
            Live Amazon Tag Resolution Tester
          </h4>
        </div>
        <p style={{ fontSize: '0.8125rem', color: '#64748B', marginBottom: '1rem' }}>
          Paste any Amazon product link to instantly verify which regional tag from your database gets attached.
        </p>

        <form onSubmit={handleTestUrl} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <input
            type="text"
            placeholder="Paste Amazon product URL (e.g. https://www.amazon.co.uk/dp/B08N5WRWNW or https://www.amazon.de/...)"
            value={testUrl}
            onChange={(e) => setTestUrl(e.target.value)}
            className="input-field"
            style={{ flex: 1, minWidth: '280px', fontSize: '0.8438rem' }}
          />
          <button
            type="submit"
            disabled={testLoading}
            className="btn-emerald"
            style={{ padding: '0.6rem 1.25rem', borderRadius: '10px', fontSize: '0.8438rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
          >
            {testLoading ? 'Resolving...' : 'Test Tag Resolution'}
          </button>
        </form>

        {testResult && (
          <div style={{ marginTop: '1.25rem', padding: '1rem 1.25rem', borderRadius: '12px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
              <span style={{ fontSize: '1.25rem' }}>{testResult.flag}</span>
              <span style={{ fontWeight: 800, color: '#0F172A', fontSize: '0.9375rem' }}>
                Detected Store: {testResult.detectedMarketplace} ({testResult.countryCode})
              </span>
              <span style={{ fontSize: '0.75rem', backgroundColor: '#ECFDF5', color: '#059669', padding: '0.15rem 0.5rem', borderRadius: '6px', fontWeight: 700 }}>
                Matched {testResult.domain}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.75rem', marginTop: '0.75rem' }}>
              <div>
                <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: 600, display: 'block' }}>Active Tracking Tag Applied:</span>
                <span style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0891B2', fontSize: '0.9375rem' }}>
                  {testResult.activeTag}
                </span>
              </div>
              <div>
                <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: 600, display: 'block' }}>Detected ASIN:</span>
                <span style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F172A', fontSize: '0.9375rem' }}>
                  {testResult.asin || 'N/A'}
                </span>
              </div>
            </div>

            <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid #E2E8F0' }}>
              <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>
                Generated Tracked Destination URL:
              </span>
              <a
                href={testResult.affiliateUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontFamily: 'monospace',
                  fontSize: '0.8125rem',
                  color: '#2563EB',
                  wordBreak: 'break-all',
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                }}
              >
                <span>{testResult.affiliateUrl}</span>
                <ExternalLink size={13} />
              </a>
            </div>
          </div>
        )}
      </div>

      {/* Modal: Add New Amazon Tag */}
      {isAddModalOpen && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' }}>
          <div className="ilearner-card" style={{ maxWidth: '580px', width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '2rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <div>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                  Add New Amazon Marketplace Tag
                </h3>
                <p style={{ fontSize: '0.8125rem', color: '#64748B', margin: '0.25rem 0 0 0' }}>
                  Register an official Associate Tracking ID for any regional Amazon store.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Quick Presets */}
            <div style={{ marginBottom: '1.25rem', padding: '0.75rem', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '0.375rem' }}>
                Quick Preset Fill (Click to select):
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                {PRESET_COUNTRIES.map((p) => (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => applyPreset(p)}
                    style={{
                      padding: '0.25rem 0.5rem',
                      borderRadius: '6px',
                      border: '1px solid #CBD5E1',
                      backgroundColor: '#FFFFFF',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                    }}
                  >
                    <span>{p.flag}</span>
                    <span>{p.name}</span>
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleCreateTag} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Country Code *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. JP"
                    maxLength={5}
                    value={formData.countryCode}
                    onChange={(e) => setFormData({ ...formData, countryCode: e.target.value.toUpperCase() })}
                    className="input-field"
                    required
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Country Name *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Japan"
                    value={formData.countryName}
                    onChange={(e) => setFormData({ ...formData, countryName: e.target.value })}
                    className="input-field"
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 3fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Flag Emoji
                  </label>
                  <input
                    type="text"
                    placeholder="🇯🇵"
                    value={formData.flag}
                    onChange={(e) => setFormData({ ...formData, flag: e.target.value })}
                    className="input-field"
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Amazon Domain *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. www.amazon.co.jp"
                    value={formData.domain}
                    onChange={(e) => setFormData({ ...formData, domain: e.target.value })}
                    className="input-field"
                    required
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#0F172A', display: 'block', marginBottom: '0.375rem' }}>
                  Associate Tracking ID (Tag) *
                </label>
                <input
                  type="text"
                  placeholder="e.g. hk80-jp-21"
                  value={formData.tag}
                  onChange={(e) => setFormData({ ...formData, tag: e.target.value.trim() })}
                  className="input-field"
                  style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.9375rem', borderColor: '#06B6D4' }}
                  required
                />
                <span style={{ fontSize: '0.75rem', color: '#64748B', marginTop: '0.25rem', display: 'block' }}>
                  Links use this shared tag when their creator has no dedicated tracking ID for this marketplace.
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Currency Symbol
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. ¥"
                    value={formData.currencySymbol}
                    onChange={(e) => setFormData({ ...formData, currencySymbol: e.target.value })}
                    className="input-field"
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Currency Code
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. JPY"
                    value={formData.currencyCode}
                    onChange={(e) => setFormData({ ...formData, currencyCode: e.target.value.toUpperCase() })}
                    className="input-field"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.75rem' }}>
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  style={{ padding: '0.625rem 1.25rem', borderRadius: '10px', backgroundColor: '#F1F5F9', color: '#475569', border: '1px solid #E2E8F0', fontWeight: 600, fontSize: '0.8438rem', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="btn-teal"
                  style={{ padding: '0.625rem 1.5rem', borderRadius: '10px', fontWeight: 700, fontSize: '0.8438rem' }}
                >
                  {isSubmitting ? 'Saving Tag...' : 'Save Amazon Tag'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Existing Amazon Tag */}
      {editingTag && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' }}>
          <div className="ilearner-card" style={{ maxWidth: '540px', width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '2rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '1.75rem' }}>{editingTag.flag || '🌐'}</span>
                <div>
                  <h3 style={{ fontSize: '1.1875rem', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                    Edit Tag: {editingTag.countryName} ({editingTag.countryCode})
                  </h3>
                  <span style={{ fontSize: '0.75rem', color: '#64748B', fontFamily: 'monospace' }}>
                    {editingTag.domain}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingTag(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8' }}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleUpdateTag} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              
              {/* The Key Field: Tracking ID */}
              <div>
                <label style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#0F172A', display: 'block', marginBottom: '0.375rem' }}>
                  Associate Tracking ID (Tag) *
                </label>
                <input
                  type="text"
                  value={editingTag.tag}
                  onChange={(e) => setEditingTag({ ...editingTag, tag: e.target.value.trim() })}
                  className="input-field"
                  style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: '1.0625rem', borderColor: '#06B6D4', padding: '0.625rem 0.875rem' }}
                  required
                />
                <span style={{ fontSize: '0.75rem', color: '#059669', fontWeight: 600, marginTop: '0.375rem', display: 'block' }}>
                  ✓ Instant Update: Applies to all future link generations & redirects immediately without Vercel redeployment.
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Country Name
                  </label>
                  <input
                    type="text"
                    value={editingTag.countryName}
                    onChange={(e) => setEditingTag({ ...editingTag, countryName: e.target.value })}
                    className="input-field"
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Flag Emoji
                  </label>
                  <input
                    type="text"
                    value={editingTag.flag}
                    onChange={(e) => setEditingTag({ ...editingTag, flag: e.target.value })}
                    className="input-field"
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                  Marketplace Domain
                </label>
                <input
                  type="text"
                  value={editingTag.domain}
                  onChange={(e) => setEditingTag({ ...editingTag, domain: e.target.value })}
                  className="input-field"
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Currency Symbol
                  </label>
                  <input
                    type="text"
                    value={editingTag.currencySymbol}
                    onChange={(e) => setEditingTag({ ...editingTag, currencySymbol: e.target.value })}
                    className="input-field"
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '0.375rem' }}>
                    Currency Code
                  </label>
                  <input
                    type="text"
                    value={editingTag.currencyCode}
                    onChange={(e) => setEditingTag({ ...editingTag, currencyCode: e.target.value.toUpperCase() })}
                    className="input-field"
                  />
                </div>
              </div>

              {/* Status Toggle */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.25rem' }}>
                <input
                  type="checkbox"
                  id="tagIsActive"
                  checked={editingTag.isActive}
                  onChange={(e) => setEditingTag({ ...editingTag, isActive: e.target.checked })}
                  style={{ width: '16px', height: '16px', accentColor: '#06B6D4', cursor: 'pointer' }}
                />
                <label htmlFor="tagIsActive" style={{ fontSize: '0.8438rem', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
                  Marketplace Active (accepts links & redirects)
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1rem' }}>
                <button
                  type="button"
                  onClick={() => setEditingTag(null)}
                  style={{ padding: '0.625rem 1.25rem', borderRadius: '10px', backgroundColor: '#F1F5F9', color: '#475569', border: '1px solid #E2E8F0', fontWeight: 600, fontSize: '0.8438rem', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="btn-teal"
                  style={{ padding: '0.625rem 1.5rem', borderRadius: '10px', fontWeight: 700, fontSize: '0.8438rem' }}
                >
                  {isSubmitting ? 'Saving Changes...' : 'Save Tag Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

