import { handleApi } from '@/backend/adapter';
import { testAmazonTagResolution } from '@/backend/controllers/adminController';

export async function POST(request, context) {
    return handleApi(request, testAmazonTagResolution, { context, requireAdmin: true });
}

