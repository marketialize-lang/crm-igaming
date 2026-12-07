import { req } from "./http";
export type Rule = { from: string; to: string; transform?: string; map?: Record<string,string> };
export type Route = { name: string; path: string; type: string; rowsPath: string; rules: Rule[]; constants: Record<string,string|boolean|number>; sinceParam?: string; untilParam?: string; dateFormat: "iso"|"unix_seconds"|"unix_milliseconds"; pageParam?: string; pageSizeParam?: string; pageMode: "number"|"offset"|"cursor"; cursorPath?: string; pageSize: number };
export type Profile = { version: 1; name: string; baseUrl: string; auth: "bearer"|"header"|"none"; authHeader: string; routes: Route[] };
export type Input = { profile: Profile; credential?: string; startAt: string; endAt: string|null; intervalSeconds: number; followLive: boolean; enableAutomations: boolean };
export type Preview = { checkedAt: string; from: string; to: string; results: { route: number; fields: string[]; rules: Rule[]; rows: number; dateFilteredByApi: boolean; error: string|null; tested: { row: number; valid: boolean; type?: string|null; occurredAt?: string|null; fields: string[] }[] }[] };
export type Connection = { id:string;name:string;start_at:string;end_at:string|null;synced_until:string|null;live_after:string|null;timezone:string;active:boolean;interval_seconds:number;last_run_at:string|null;last_status:string|null;lease_until:string|null;last_result:{fetched?:number;accepted?:number;duplicate?:number;rejected?:number;outsidePeriod?:number;from?:string;to?:string;checkedAt?:string;issues?:{route:string;row:number;code:string}[]};states:{status:string;count:number;first_event:string|null;last_event:string|null;last_received:string|null}[] };
const path = (b:string) => `/brands/${b}/api-connections`;
export const apiConnections = {
 profile:(b:string,body:unknown)=>req<Profile>("POST",path(b)+"/profile",body),
 period:(b:string,body:{preset:string;from?:string;to?:string})=>req<{startAt:string;endAt:string|null;timezone:string}>("POST",path(b)+"/period",body),
 preview:(b:string,body:Input)=>req<Preview>("POST",path(b)+"/preview",body),
 create:(b:string,body:Input)=>req<{id:string}>("POST",path(b),body),
 list:(b:string)=>req<Connection[]>("GET",path(b)),
 run:(b:string,id:string)=>req<{status:string}>("POST",path(b)+`/${id}/run`),
 toggle:(b:string,id:string,active:boolean)=>req("PUT",path(b)+`/${id}`,{active}),
 remove:(b:string,id:string)=>req("DELETE",path(b)+`/${id}`),
 export:(b:string,id:string)=>req<Profile>("GET",path(b)+`/${id}/profile`),
};
