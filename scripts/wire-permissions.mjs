import {readFileSync,writeFileSync} from 'node:fs';
function change(file,edit) {
 const source=readFileSync(file,'utf8');
 const result=edit(source.replaceAll('\r\n','\n'));
 writeFileSync(file,source.includes('\r\n')?result.replaceAll('\n','\r\n'):result);
}
change('src/server/domain/etl-logic.ts',s=>s.slice(0,s.indexOf('export type PermissionAction =')).replace('import type { ExtractionStrategy',`import { DEFAULT_ROLES, type PermissionAction } from './permissions.ts';
export type { PermissionAction } from './permissions.ts';
import type { ExtractionStrategy`)+`/** Default policy for offline domain checks. Live requests use middleware/access. */
export function hasPermission(role: UserRole, action: PermissionAction): boolean {
  const definition = DEFAULT_ROLES.find(r => r.id === role);
  return !!definition && (action === 'workspace:read' || definition.permissions.includes(action));
}
`);
for(const router of ['enterprise','phase11','ai','v1']){
 change(`src/server/api/${router}-router.ts`,s=>{
 const main=router==='v1';
 s=s.replace('  resolveTenantScopeForUser,\n','').replace('  type TenantScopeFilter,\n','');
 if(main){
 s=s.replace(/async function resolveActor[\s\S]+?(?=function denyTenant)/,'')
 .replace('  hasPermission,\n','').replace('  type PermissionAction,\n','')
 .replace('  authenticateWithProvider,','  authenticateAccount,')
 .replace('await authenticateWithProvider(\n      parsed.data.provider,','await authenticateAccount(')
 .replace("!isPostgresConfigured() && parsed.data.provider === 'local'","!isPostgresConfigured()")
 .replace('local PostgreSQL/env override + future LDAP/AD provider boundary','local PostgreSQL/env override or pre-registered LDAP account')
 .replace(`    const actor = await resolveActor(req);`, `    const actor = await checkPermissionOrDeny(req, res, 'workspace:read');
    if (!actor) return;`)
 .replace("const actor = await resolveActor(req).catch(() => null);","const actor = req.user ? { user: req.user } : null;")
 .replace("v1Router.use(requireAuth);","v1Router.use(requireAuth);\nv1Router.use(rolesRouter);")
 .replace('  updateUserSchema,','  userRoleEnum,\n  updateUserSchema,')
 .replace(/    const roleSchema = z\.object\(\{\n      role: z.enum\(\[[\s\S]*?    \}\);/,'    const roleSchema = z.object({ role: userRoleEnum });');
 for(const user of ['created','dbUser','actor.user']){
 const start=s.indexOf(`const memberships = await getUserTenantMemberships(${user}.id);`);
 if(start<0) throw Error(user);
 s=s.slice(0,start)+s.slice(start).replace(`const memberships = await getUserTenantMemberships(${user}.id);`,`const profile = await accessProfile(${user});\n    const { memberships } = profile;`).replace('        memberships,\n      },','        ...profile,\n      },');
 }
 s=`import { authorize as checkPermissionOrDeny, accessProfile, mayManageUser } from '../middleware/access.ts';
import { rolesRouter } from './roles-router.ts';
`+s;
 }else{
 s=s.replace(/async function authorize(?:Ai)?\([\s\S]*?\n\}\n/,'')
 .replace("import { hasPermission, type PermissionAction } from '../domain/etl-logic.ts';","import { authorize } from '../middleware/access.ts';")
 .replace('upsertUserFromToken, writeAuditLog','writeAuditLog').replace('  upsertUserFromToken,\n','')
 .replace("import type { UserRole } from '../../shared/types/platform.ts';\n",'')
 .replaceAll('actor.email','actor.user.email');
 }
 return s.replace(/(\w+Router\.(get|put|post|patch|delete)\('([^']+)'[^\n]*\n  try \{\n    const actor = await )(authorizeAi|authorize|checkPermissionOrDeny)\(req, res, '([^']+)'\)/g,(_,prefix,method,path,fn,old)=>{
 let action=old;
 if(path.startsWith('/ai/')){
 action='ai:use';
 if(path==='/ai/pipelines/create') action+="', 'pipeline:create', 'connection:read";
 if(path.endsWith('apply-diff')) action+="', 'pipeline:write', 'pipeline:read";
 if(path.includes('/stored-procedure/')||path.includes('/sql/')) action+="', 'connection:read";
 }else if(path.startsWith('/dashboard/'))action='dashboard:read';
 else if(path.startsWith('/connections')){
 if(method==='delete')action='connection:delete';
 else if(old==='workspace:read')action=path.endsWith('/preview')?"connection:read', 'connection:preview":'connection:read';
 }else if(path.startsWith('/runtime/')&&method==='get')action='runtime:read';
 else if(path==='/metadata'||path==='/schema-drift/status'||path==='/lineage/graph')action='catalog:read';
 else if(path==='/pipelines'&&method==='post')action='pipeline:create';
 else if(path.startsWith('/schedules')||path.endsWith('/schedule')||path==='/airflow/dags'||path.endsWith('/:dagId/pause'))action=method==='get'?'schedule:read':'schedule:write';
 else if(path.startsWith('/executions'))action=method==='get'?'execution:read':'execution:cancel';
 else if(path.startsWith('/cdc/')&&method==='get')action='execution:read';
 else if(path==='/logs')action='logs:read';
 else if(path==='/workers')action='infrastructure:read';
 else if(path.startsWith('/alerts/'))action='alerts:manage';
 else if(old==='workspace:read'&&!path.startsWith('/tenants'))action=/^\/(quality-rules|data-quality|contracts)/.test(path)?'quality:read':'pipeline:read';
 return prefix+(main?fn:'authorize')+`(req, res, '${action}')`;
 });
 });
}
