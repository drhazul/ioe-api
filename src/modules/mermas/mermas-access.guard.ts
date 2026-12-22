import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessService } from '../access/access.service';

type View = 'gestion' | 'consulta' | 'auditoria';
type Rule = { view: View | 'etiqueta' | 'catalogo' | 'selector'; extra?: 'canCreate' | 'canUpdate' | 'canDelete' };
const key = 'mermas:permissions';
export const mermaCodes = {
  gestion: 'DAT_JAA_MERM', consulta: 'DAT_CONSU_MERMA', auditoria: 'DAT_AUDIT_MERMA',
};
export function mermaView(raw: unknown): View {
  if (raw === undefined || raw === 'gestion') return 'gestion';
  if (raw === 'consulta' || raw === 'auditoria') return raw;
  throw new ForbiddenException('Vista de mermas no autorizada.');
}
export const MermaPermission = (view: Rule['view'], extra?: Rule['extra']) =>
  SetMetadata(key, { view, extra });

@Injectable()
export class MermasAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const rule = this.reflector.get<Rule>(key, context.getHandler());
    if (!rule) throw new ForbiddenException('Operacion sin permiso definido.');
    const { user, query } = context.switchToHttp().getRequest();
    const codes = rule.view === 'catalogo' ? Object.values(mermaCodes) :
      rule.view === 'etiqueta' ? [query?.vista === 'gestion' ? mermaCodes.gestion : mermaCodes.consulta] :
      [mermaCodes[rule.view === 'selector' ? mermaView(query?.vista) : rule.view]];
    for (const code of codes) {
      const flags = await this.access.getEffectiveCrudPermissions(user, code, 'mermas', true);
      if (flags.canRead && (!rule.extra || flags[rule.extra])) return true;
    }
    throw new ForbiddenException('Sin permiso para esta operacion de mermas.');
  }
}
