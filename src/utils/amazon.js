export {
    parseAmazonUrl,
    extractAsin,
    unshortenUrl,
    resolveAmazonProduct,
    REGIONAL_MARKETPLACES,
    MARKETPLACES,
    MARKETPLACE_LIST,
    DYNAMIC_TAGS,
    refreshMarketplacesFromDb,
    detectMarketplace,
    getAffiliateTagForMarketplace,
    detectVisitorCountry,
    buildLocalizedAffiliateUrl,
    withAmazonTracking
} from '@/backend/utils/amazon';
