import { handleApi } from '@/backend/adapter';
import { getAdminAmazonTags, createAdminAmazonTag } from '@/backend/controllers/adminController';

export async function GET(request, context) {
    return handleApi(request, getAdminAmazonTags, { context, requireAdmin: true });
}

export async function POST(request, context) {
    return handleApi(request, createAdminAmazonTag, { context, requireAdmin: true });
}

