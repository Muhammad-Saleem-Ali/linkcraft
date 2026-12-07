import { handleApi } from '@/backend/adapter';
import { getPartnerTrackingIds, setPartnerTrackingIds } from '@/backend/controllers/partnerTrackingController';

export function GET(request, context) {
    return handleApi(request, getPartnerTrackingIds, { context, requireAdmin: true });
}

export function POST(request, context) {
    return handleApi(request, setPartnerTrackingIds, { context, requireAdmin: true });
}
