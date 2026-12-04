import { req } from "./http";
export interface IntegrationTemplate { id:string; platform:string; method:"webhook"|"postback"|"database"|"spreadsheet"; currencies:string[]; mappings:Record<string,unknown>; parameterNames:Record<string,string>; updatedAt:string }
const path=(brandId:string)=>`/brands/${brandId}/integration-templates`;
export const integrationTemplatesApi={
 list:(brandId:string)=>req<{templates:IntegrationTemplate[]}>("GET",path(brandId)),
 save:(brandId:string,body:Omit<IntegrationTemplate,"id"|"updatedAt">)=>req<IntegrationTemplate>("POST",path(brandId),body),
 import:(brandId:string,body:Omit<IntegrationTemplate,"id"|"updatedAt">)=>req<IntegrationTemplate>("POST",`${path(brandId)}/import`,body),
 export:(brandId:string,id:string)=>req<Omit<IntegrationTemplate,"id"|"updatedAt"> & {version:number}>("GET",`${path(brandId)}/${id}/export`),
 remove:(brandId:string,id:string)=>req<{deleted:boolean}>("DELETE",`${path(brandId)}/${id}`),
};
