'use client';
import { useState } from 'react';
import { authFetch } from '@/utils/auth';

export default function PartnerPasswordForm({ partner, showToast }) {
    const [editing, setEditing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    async function changePassword(event) {
        event.preventDefault();
        if (saving) return;
        const fields = new FormData(event.currentTarget);
        const password = fields.get('password');
        if (password !== fields.get('confirmPassword')) {
            setError('Enter the same password in both fields.');
            return;
        }

        setSaving(true);
        setError('');
        try {
            const response = await authFetch(`/api/admin/users/${encodeURIComponent(partner.id)}/password`, {
                method: 'PUT',
                body: JSON.stringify({ password }),
            });
            const data = await response.json();
            if (!response.ok || !data.success) {
                setError(data.error || 'Could not change the password.');
                return;
            }
            setEditing(false);
            showToast(`Password changed for ${partner.name}.`);
        } catch {
            setError('Could not change the password. Please try again.');
        } finally {
            setSaving(false);
        }
    }

    return (
        <section style={{ marginBottom: '1.25rem', padding: '1rem', borderRadius: '14px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            {editing ? (
                <form onSubmit={changePassword} aria-label="Change partner password" style={{ display: 'grid', gap: '0.75rem' }}>
                    <label className="input-group">
                        <span className="input-label">New password</span>
                        <input className="input-field" type="password" name="password" required minLength={6}
                            autoComplete="new-password" placeholder="At least 6 characters" disabled={saving} />
                    </label>
                    <label className="input-group">
                        <span className="input-label">Confirm new password</span>
                        <input className="input-field" type="password" name="confirmPassword" required
                            autoComplete="new-password" disabled={saving} />
                    </label>
                    <p style={{ margin: 0, fontSize: '0.8125rem', color: '#475569' }}>
                        The partner will need to sign in again with the new password.
                    </p>
                    {error && <p role="alert" style={{ margin: 0, color: '#B91C1C' }}>{error}</p>}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save password'}</button>
                        <button className="btn btn-secondary" type="button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
                    </div>
                </form>
            ) : (
                <button className="btn btn-secondary" type="button" onClick={() => { setError(''); setEditing(true); }}>Change password</button>
            )}
        </section>
    );
}
