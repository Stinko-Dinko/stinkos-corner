import Stripe from 'stripe';
import variants from './catalog.generated.json';
import {createHandler} from './worker-core.mjs';
const handler=createHandler({variants,makeStripe:key=>new Stripe(key,{httpClient:Stripe.createFetchHttpClient()}),cryptoProvider:Stripe.createSubtleCryptoProvider()});
export default {fetch:handler};
