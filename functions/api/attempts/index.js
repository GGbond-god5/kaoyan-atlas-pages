import { handle } from '../../_lib/platform.js';
export const onRequest = ({request,env,params,waitUntil}) => handle(request,env,'attempts',params,waitUntil);
