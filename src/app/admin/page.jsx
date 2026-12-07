'use client';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import AdminHeader from '@/components/AdminHeader';
import AdminOverviewTab from '@/components/AdminOverviewTab';
import AdminUsersTab from '@/components/AdminUsersTab';
import AdminReportsTab from '@/components/AdminReportsTab';
import AdminPayoutsTab from '@/components/AdminPayoutsTab';
import AdminLinksTab from '@/components/AdminLinksTab';
import AdminTagsTab from '@/components/AdminTagsTab';
import Toast from '@/components/Toast';
import { usePageData } from '@/hooks/usePageData';
import { authFetch, getCurrentUser, getAuthToken } from '@/utils/auth';

export default function AdminPage() {
    const router = useRouter();
    const [activeTab, setActiveTab] = useState('overview');
    const [resources, setResources] = useState({});
    const [failed, setFailed] = useState({});
    const [toastMsg, setToastMsg] = useState(null);
    const metrics = resources.overview?.metrics;

    const showToast = (msg) => {
        setToastMsg(msg);
        setTimeout(() => setToastMsg(null), 3200);
    };

    const loadResource = useCallback(async (resource, signal) => {
        if (!getAuthToken()) {
            router.replace('/login');
            return false;
        }
        const user = getCurrentUser();
        if (user && user.role !== 'admin') {
            router.replace('/dashboard');
            return false;
        }
        try {
            const response = await authFetch(`/api/admin/${resource}`, { signal });
            if (signal.aborted) return false;
            if (response.status === 403 && getAuthToken()) {
                router.replace('/dashboard');
            }
            const data = response.ok ? await response.json() : null;
            if (!data?.success) throw new Error('Could not load ' + resource);
            if (signal.aborted) return false;
            setResources(prev => ({ ...prev, [resource]: data }));
            setFailed(prev => prev[resource] ? { ...prev, [resource]: false } : prev);
            return true;
        } catch {
            if (!signal.aborted) setFailed(prev => ({ ...prev, [resource]: true }));
            return false;
        }
    }, [router]);

    // Header badges use the overview. Only the affiliates tab also needs marketplace choices.
    const loadOverview = useCallback(signal => loadResource('overview', signal), [loadResource]);
    const loadPanel = useCallback(async signal => {
        if (activeTab === 'users') {
            const results = await Promise.all([loadResource('users', signal), loadResource('tags', signal)]);
            return results.every(Boolean);
        }
        return loadResource(activeTab, signal);
    }, [activeTab, loadResource]);
    const refreshOverview = usePageData(loadOverview);
    const refreshPanel = usePageData(loadPanel, activeTab !== 'overview');
    const currentRefresh = useRef(null);
    // A mutation can finish after its tab is closed. Refresh the currently mounted view.
    useEffect(() => {
        currentRefresh.current = async () => {
            if (activeTab === 'overview') return refreshOverview();
            const results = await Promise.all([refreshOverview(), refreshPanel()]);
            return results.every(Boolean);
        };
        return () => { currentRefresh.current = null; };
    }, [activeTab, refreshOverview, refreshPanel]);
    const refreshPage = () => currentRefresh.current?.();

    function openTab(tab) {
        if (tab === 'overview' && activeTab !== tab) refreshOverview();
        setActiveTab(tab);
    }

    function updateRows(resource, change) {
        setResources(prev => {
            const current = prev[resource];
            if (!current) return prev;
            return { ...prev, [resource]: { ...current, [resource]: change(current[resource]) } };
        });
    }

    const handleUpdateStatus = async (userId, newStatus) => {
        const res = await authFetch(`/api/admin/users/${userId}/status`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: newStatus }),
        });
        const data = await res.json();
        if (!data.success)
            throw new Error(data.error);
        updateRows('users', prev => prev.map((u) => (u.id === userId ? { ...u, status: newStatus } : u)));
        refreshPage();
    };
    const handleUpdateCommission = async (userId, newRate) => {
        const res = await authFetch(`/api/admin/users/${userId}/commission`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ commissionRate: newRate }),
        });
        const data = await res.json();
        if (!data.success)
            throw new Error(data.error);
        updateRows('users', prev => prev.map((u) => (u.id === userId ? { ...u, commissionRate: newRate } : u)));
        refreshPage();
    };
    const handleCreateUser = async (userData) => {
        const res = await authFetch('/api/admin/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(userData),
        });
        const data = await res.json();
        if (!data.success) {
            throw new Error(data.error || 'Failed to create user');
        }
        updateRows('users', prev => [data.user, ...prev]);
        refreshPage();
        return data.user;
    };
    const handleProcessPayout = async (payoutId, receiptTitle) => {
        const res = await authFetch(`/api/admin/payouts/${payoutId}/pay`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ receiptTitle }),
        });
        const data = await res.json();
        if (!data.success)
            throw new Error(data.error);
        updateRows('payouts', prev => prev.map((p) => (p.id === payoutId ? { ...p, status: 'paid', receiptTitle } : p)));
        refreshPage();
    };
    return (<div style={{ minHeight: '100vh', backgroundColor: '#F8FAFC', color: '#0F172A' }}>
      {/* Admin Navigation Bar */}
      <AdminHeader activeTab={activeTab} setActiveTab={openTab} onRefresh={async () => {
            const refreshed = await refreshPage();
            showToast(refreshed ? 'Dashboard updated.' : 'Could not refresh the dashboard.');
        }} pendingApprovals={metrics?.pendingAffiliates || 0} pendingPayouts={metrics?.pendingPayoutsCount || 0}/>

      {/* Main Container */}
      <main style={{ maxWidth: '1180px', margin: '0 auto', padding: '2rem 1.25rem' }}>
        {activeTab !== 'reports' && (failed[activeTab] || (activeTab === 'users' && failed.tags)) && (
          <p role="alert">Could not refresh this section. <button type="button" className="btn-secondary" onClick={refreshPage}>Retry</button></p>
        )}
        {!resources[activeTab] && !failed[activeTab] && !['overview', 'reports'].includes(activeTab) && (
          <p role="status">Loading {activeTab}…</p>
        )}
        {activeTab === 'overview' && (!failed.overview || metrics) && (<AdminOverviewTab metrics={metrics} topPartners={resources.overview?.topPartners || []} onNavigateTab={openTab} showToast={showToast}/>)}

        {activeTab === 'tags' && resources.tags && (<AdminTagsTab tags={resources.tags.tags || []} onRefresh={refreshPage} showToast={showToast}/>)}

        {activeTab === 'users' && resources.users && (<AdminUsersTab users={resources.users.users || []} marketplaces={resources.tags?.tags || []} onUpdateStatus={handleUpdateStatus} onUpdateCommission={handleUpdateCommission} onCreateUser={handleCreateUser} showToast={showToast}/>)}

        {activeTab === 'reports' && (<AdminReportsTab reports={resources.reports} reportsFailed={failed.reports} showToast={showToast} onRefresh={refreshPage}/>)}

        {activeTab === 'payouts' && resources.payouts && (<AdminPayoutsTab payouts={resources.payouts.payouts || []} onProcessPayout={handleProcessPayout} showToast={showToast}/>)}

        {activeTab === 'links' && resources.links && (<AdminLinksTab links={resources.links.links || []} showToast={showToast}/>)}
      </main>

      {/* Global Toast Notifications */}
      <Toast message={toastMsg}/>
    </div>);
}
