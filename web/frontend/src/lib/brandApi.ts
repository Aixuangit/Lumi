import { request } from './api';
import type { UploadedFile } from './api';
export interface BrandProduct { id: string; name: string; specification: string; sellingPoints: string; price: string; scenarios: string; allowedClaims: string }
export interface BrandAccount { id: string; name: string; platform: string; persona: string }
export interface BrandAsset { source?: string; modified?: number; id: string; brandId: string; name: string; role: string; version: number; archived: boolean }
export interface Brand { assetFolder?: string; assetFolderError?: string; archived?: boolean; id: string; version: number; name: string; description: string; positioning: string; audience: string; voice: string; colors: string; tags: string; restrictions: string; products: BrandProduct[]; accounts: BrandAccount[]; assets: BrandAsset[] }
export interface ImagePlan { sourceId: string; selected: boolean; kind: 'card'|'scene'; caption: string; instructions: string; preserve: string; assetIds: string[]; region: {x:number;y:number;w:number;h:number}; fontSize: number; color: string; background: string }
export interface BrandCopy { title: string; body: string; tags: string[]; plans: ImagePlan[] }
export interface BrandJob { id: string; kind: string; state: string; message: string; sourceId: string; model: string }
export interface BrandCreation { id: string; brand: Brand; product: BrandProduct|null; account: BrandAccount|null; persona: string; goal: string; revision: number; copyRevision: number; confirmedRevision: number; copy: BrandCopy|null; originals: {id:string;name:string;referenceId:string}[]; assets: BrandAsset[]; references: {id:string;title:string;body:string;notes:string;sourceUrl:string}[]; images: Record<string,{file:string;background?:string;copyRevision:number;acceptedRevision:number}>; jobs: BrandJob[]; project: string; created: number }
export interface StudioCapabilities { image: {configured:boolean;model:string;cost:number|null;message:string;multiImage:boolean}; text: {models:{id:string;label:string}[];defaultModel:string;message:string} }
const json = (value: unknown): RequestInit => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
export const fetchBrands = () => request<Brand[]>('/api/brands');
export const saveBrand = (brand: Brand) => request<Brand>(`/api/brands${brand.id?'/'+brand.id:''}`,{...json(brand),method:brand.id?'PUT':'POST'});
export const uploadBrandAsset = (id:string,file:File,name:string,role:string,replace='') => {const body=new FormData();body.append('file',file);body.append('name',name);body.append('role',role);body.append('replace',replace);return request<Brand>(`/api/brands/${id}/assets`,{method:'POST',body});};
const base=()=>window.location.pathname.replace(/\/index\.html$/,'').replace(/\/$/,'');
export const editBrandAsset=(id:string,name:string,role:string)=>request<Brand>(`/api/brands/assets/${id}`,{...json({name,role}),method:'PUT'});
export const brandAssetUrl=(id:string,thumbnail=false)=>`${base()}/api/brands/assets/${encodeURIComponent(id)}/media${thumbnail?'?thumbnail=true':''}`;
export const studioMediaUrl=(id:string,media:string)=>`${base()}/api/brand-creations/${encodeURIComponent(id)}/media/${encodeURIComponent(media)}`;
export const fetchCreations=()=>request<BrandCreation[]>('/api/brand-creations');
export const fetchCreation=(id:string)=>request<BrandCreation>(`/api/brand-creations/${id}`);
export const fetchStudioCapabilities=()=>request<StudioCapabilities>('/api/brand-creations/capabilities');
export const createBrandCreation=(value:{brandId:string;productId?:string;accountId?:string;goal:string;referenceIds:string[];mediaIds:string[];assetIds?:string[]})=>request<BrandCreation>('/api/brand-creations',json(value));
export const saveBrandCopy=(c:BrandCreation,copy:BrandCopy)=>request<BrandCreation>(`/api/brand-creations/${c.id}/copy`,{...json({revision:c.revision,copy}),method:'PUT'});
export const creationAction=(c:BrandCreation,action:string,extra:Record<string,unknown>={})=>request<BrandCreation>(`/api/brand-creations/${c.id}/${action}`,json({revision:c.revision,...extra}));
export const cancelBrandJob=(id:string)=>request<BrandCreation>(`/api/brand-creations/tasks/${id}/cancel`,json({}));
export const newBrand=():Brand=>({id:'',version:0,name:'',description:'',positioning:'',audience:'',voice:'',colors:'',tags:'',restrictions:'',products:[],accounts:[],assets:[]});
export const newProduct=():BrandProduct=>({id:crypto.randomUUID(),name:'',specification:'',sellingPoints:'',price:'',scenarios:'',allowedClaims:''});
export const newAccount=():BrandAccount=>({id:crypto.randomUUID(),name:'',platform:'xiaohongshu',persona:''});
export const newPlan=(id:string):ImagePlan=>({sourceId:id,selected:true,kind:'card',caption:'',instructions:'',preserve:'',assetIds:[],region:{x:.08,y:.12,w:.84,h:.76},fontSize:36,color:'#302820',background:'#fff8e8'});

export interface BrandChatImportInput {brandId:string;productId:string;accountId:string;goal:string;referenceIds:string[];assetIds?:string[];referenceMediaIds?:string[];operationId?:string}
export interface BrandChatImportResult {title:string;content:string;context?:string;manifestId:string}
export const importBrandChat=(sessionId:string,input:BrandChatImportInput)=>request<BrandChatImportResult>('/api/brand-chat-import',json({sessionId,...input}),input.brandId);
export const fetchChatMaterials=(sessionId:string,manifestId='',brandId?:string)=>request<BrandChatImportResult & {media:{id:string;name:string;mime:string;url:string}[]}>(`/api/brand-chat-materials/${encodeURIComponent(sessionId)}?manifestId=${encodeURIComponent(manifestId)}`,undefined,brandId);
export const fetchMaterialStorage=()=>request<{objects:number;originalBytes:number;legacyAliases:number}>('/api/material-storage');
export const attachBrandMaterials=(sessionId:string,assetIds:string[],productIds:string[],brandId?:string)=>request<{files:UploadedFile[]}>('/api/brand-material-attachments',json({sessionId,assetIds,productIds}),brandId);

export interface WorkspaceConfig { defaultBrandId: string; migrationVersion: number; brands: Brand[] }
export const fetchWorkspace = () => request<WorkspaceConfig>('/api/brand-workspace',undefined,null);
export const archiveBrand = (brand: Brand, archived: boolean) => request<Brand>(`/api/brands/${brand.id}/archive`, {...json({version:brand.version,archived}),method:'PUT'});
export const bindWorkspaceSessions = (sessions: {id:string;brandId?:string}[]) => request<{id:string;brandId:string}[]>('/api/brand-workspace/sessions',json({sessions}),null);
export const fetchSessionBrand = (id: string, brandId?:string) => request<{brandId:string;brandSnapshot?:{name:string;version:number}}>(`/api/brand-workspace/sessions/${id}?brandId=${encodeURIComponent(brandId||'')}`);

export const prepareSessionBrand = (id:string,brandId:string) => request<{brandId:string;brandSnapshot:{name:string;version:number}}>(`/api/brand-workspace/sessions/${id}/start?brandId=${encodeURIComponent(brandId)}`,{method:'POST'});
