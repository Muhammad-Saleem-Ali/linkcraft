import { handleApi } from '@/backend/adapter';
import { resetPartnerPassword } from '@/backend/controllers/adminController';

export function PUT(request, context) {
    return handleApi(request, resetPartnerPassword, { context, requireAdmin: true });
}
