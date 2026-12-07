import { handleApi } from '@/backend/adapter';
import { quoteAmazonReport } from '@/backend/controllers/adminController';

export async function POST(request, context) {
    return handleApi(request, quoteAmazonReport, { context, requireAdmin: true });
}
