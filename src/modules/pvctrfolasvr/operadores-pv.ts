import { DataSource } from 'typeorm';

export async function operadoresPv(dataSource: DataSource) {
    // Mismo catálogo histórico que el selector, sin datos personales adicionales.
    const items = await dataSource.query(
      `SELECT u.USERNAME AS username, u.SUC AS suc,
              COALESCE(NULLIF(LTRIM(RTRIM(CONCAT(u.NOMBRE, ' ', u.APELLIDOS))), ''), u.USERNAME) AS displayName,
              r.CODIGO AS rolCodigo, r.NOMBRE AS rolNombre
       FROM dbo.USUARIO u JOIN dbo.ROL r ON r.IDROL = u.IDROL
       CROSS APPLY (SELECT UPPER(CONCAT(r.CODIGO, ' ', r.NOMBRE)) AS etiqueta) rol
       WHERE rol.etiqueta LIKE '%OPV%' OR rol.etiqueta LIKE '%SUPERV%'`,
    );
    return { items };
}
