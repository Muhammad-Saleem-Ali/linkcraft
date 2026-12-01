import { handleApi } from '@/backend/adapter';
import { getActiveMarketplaces } from '@/backend/controllers/adminController';

export async function GET(request, context) {
    return handleApi(request, getActiveMarketplaces, { context });
}

