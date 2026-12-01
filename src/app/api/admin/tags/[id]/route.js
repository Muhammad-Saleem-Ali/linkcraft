import { handleApi } from '@/backend/adapter';
import { updateAdminAmazonTag, deleteAdminAmazonTag } from '@/backend/controllers/adminController';

export async function PUT(request, context) {
    return handleApi(request, updateAdminAmazonTag, { context, requireAdmin: true });
}

export async function DELETE(request, context) {
    return handleApi(request, deleteAdminAmazonTag, { context, requireAdmin: true });
}

