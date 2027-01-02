export type Side = 'pt' | 'pb' | 'pl' | 'pr' | 'mt' | 'mb' | 'ml' | 'mr'
export const SIDES: Record<string, Side[]> = {
  pt: ['pt'],
  pb: ['pb'],
  py: ['pt', 'pb'],
  pl: ['pl'],
  pr: ['pr'],
  px: ['pl', 'pr'],
  p: ['pt', 'pb', 'pl', 'pr'],
  mt: ['mt'],
  mb: ['mb'],
  my: ['mt', 'mb'],
  ml: ['ml'],
  mr: ['mr'],
  mx: ['ml', 'mr'],
}

export const LIMITS: Record<string, 'maxW' | 'minH' | 'minW'> = { max_w: 'maxW', min_h: 'minH', min_w: 'minW' }
