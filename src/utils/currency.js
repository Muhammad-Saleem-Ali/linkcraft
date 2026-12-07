const pkr = new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    currencyDisplay: 'code',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});

export function formatPkr(value) {
    if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
    return pkr.format(Number(value)).replace(/\u00a0/g, ' ');
}
