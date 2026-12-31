import Stripe from 'stripe';
import variants from './catalog.generated.json';
import {createHandler} from './worker-core.mjs';
const handler=createHandler({variants,makeStripe:key=>new Stripe(key,{httpClient:Stripe.createFetchHttpClient()}),cryptoProvider:Stripe.createSubtleCryptoProvider()});
import previewAssets from './preview.generated.mjs';
const liveHandler=createHandler({variants,makeStripe:key=>new Stripe(key,{httpClient:Stripe.createFetchHttpClient()}),cryptoProvider:Stripe.createSubtleCryptoProvider(),liveMode:true});
export default {async fetch(req,env){const url=new URL(req.url);if(url.pathname.startsWith('/live/'))return liveHandler(req,env);if(url.origin==='https://stinkos-checkout-test.stinkoscorner.workers.dev'&&req.method==='GET'&&Object.hasOwn(previewAssets,url.pathname)){if(!/^(rk|sk)_test_/.test(env.STRIPE_SECRET_KEY||''))return new Response('Sandbox not configured.',{status:503});return new Response(previewAssets[url.pathname],{headers:{'Content-Type':url.pathname.endsWith('.html')?'text/html; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'}});}return handler(req,env);}};
