// Types utilitaires non intrusifs au besoin
declare module "sql-formatter" {
  export function format(sql: string, options?: any): string;
}
