import {
  AirVent,
  Bath,
  Building2,
  Flower2,
  Footprints,
  GraduationCap,
  Hand,
  Package,
  PartyPopper,
  PawPrint,
  Refrigerator,
  Scissors,
  UtensilsCrossed,
  Wind,
  Wrench,
  Sparkles,
  WashingMachine,
  Shirt,
  Baby,
  HeartHandshake,
  Sofa,
  PaintRoller,
  Zap,
  Trash2,
  Home,
} from 'lucide-react'

export function iconForService(name = '') {
  const n = name.toLowerCase()
  if (n.includes('foot') || n.includes('reflexolog') || n.includes('pedicure')) return Footprints
  if (n.includes('massage') || n.includes('spa') || n.includes('wellness') || n.includes('facial') || n.includes('aromatherap')) return Flower2
  if (n.includes('hair') || n.includes('salon') || n.includes('barber')) return Scissors
  if (n.includes('nail') || n.includes('manicure')) return Hand
  if (n.includes('aircon') || n.includes('air cond') || /\bac\b/.test(n)) return AirVent
  if (n.includes('office') || n.includes('commercial')) return Building2
  if (n.includes('tutor') || n.includes('tuition') || n.includes('lesson')) return GraduationCap
  if (n.includes('party') || n.includes('event')) return PartyPopper
  if (n.includes('pet') || n.includes('dog') || n.includes('cat')) return PawPrint
  if (n.includes('move') || n.includes('pack') || n.includes('relocat')) return Package
  if (n.includes('bathroom') || n.includes('bath')) return Bath
  if (n.includes('fridge') || n.includes('refriger')) return Refrigerator
  if (n.includes('kitchen') || n.includes('cook') || n.includes('prep') || n.includes('chef') || n.includes('cater')) return UtensilsCrossed
  if (n.includes('dust')) return Wind
  if (n.includes('plumb') || n.includes('handyman') || n.includes('repair')) return Wrench
  if (n.includes('laundry') || n.includes('wash')) return WashingMachine
  if (n.includes('iron') || n.includes('cloth')) return Shirt
  if (n.includes('child') || n.includes('baby') || n.includes('nanny') || n.includes('sitter')) return Baby
  if (n.includes('elder') || n.includes('care')) return HeartHandshake
  if (n.includes('sofa') || n.includes('uphol') || n.includes('mattress') || n.includes('carpet')) return Sofa
  if (n.includes('paint')) return PaintRoller
  if (n.includes('electric')) return Zap
  if (n.includes('trash') || n.includes('garbage')) return Trash2
  if (n.includes('clean') || n.includes('beauty') || n.includes('makeup') || n.includes('wax')) return Sparkles
  return Home
}
