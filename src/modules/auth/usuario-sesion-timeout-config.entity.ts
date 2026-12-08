import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'USUARIO_SESION_TIMEOUT_CONFIG', schema: 'dbo' })
export class UsuarioSesionTimeoutConfigEntity {
  @PrimaryGeneratedColumn({ type: 'int' })
  IDCONFIG: number;

  @Column({ type: 'tinyint' })
  NIVEL_ALCANCE: number;

  @Column({ type: 'nvarchar', length: 80, nullable: true })
  MODULO_CODIGO: string | null;

  @Column({ type: 'nvarchar', length: 80, nullable: true })
  SUBMODULO_CODIGO: string | null;

  @Column({ type: 'nvarchar', length: 120, nullable: true })
  FUNCION_CODIGO: string | null;

  @Column({ type: 'bit' })
  HABILITADO: boolean;

  @Column({ type: 'smallint' })
  DURACION_MINUTOS: number;

  @Column({ type: 'int', nullable: true })
  ACTUALIZADO_POR: number | null;

  @Column({ type: 'datetime2', precision: 3 })
  ACTUALIZADO_EN_UTC: Date;
}
