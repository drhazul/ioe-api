import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { UsuarioEntity } from '../users/usuario.entity';

@Entity({ name: 'USUARIO_SESION', schema: 'dbo' })
export class UsuarioSesionEntity {
  @PrimaryColumn({ type: 'uniqueidentifier' })
  IDSESION: string;

  @Column({ type: 'int' })
  IDUSUARIO: number;

  @ManyToOne(() => UsuarioEntity, { nullable: false })
  @JoinColumn({ name: 'IDUSUARIO' })
  USUARIO: UsuarioEntity;

  @Column({ type: 'datetime2', precision: 3 })
  INICIADA_EN_UTC: Date;

  @Column({ type: 'datetime2', precision: 3 })
  ULTIMA_ACTIVIDAD_UTC: Date;

  @Column({ type: 'datetime2', precision: 3 })
  EXPIRA_EN_UTC: Date;

  @Column({ type: 'datetime2', precision: 3, nullable: true })
  REVOCADA_EN_UTC: Date | null;

  @Column({ type: 'nvarchar', length: 128, nullable: true })
  IP: string | null;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  USER_AGENT: string | null;
}
