// Hortalan "Natura Line" range (official technical sheets), distributed in
// Côte d'Ivoire by Arbre Bio Africa as Hortalan partner. French only — the
// page that uses it (/fr/engrais-bio-biostimulants/) is French only.
import type { ProductGroup } from './productTypes';

const img = (slug: string) => `/images/content/hortalan-${slug}.jpg`;

export const hortalanGroups: ProductGroup[] = [
  {
    id: 'biostimulants',
    title: 'Biostimulants',
    intro: "Acides aminés et extraits d'algues pour stimuler l'enracinement, la croissance et la résistance au stress (chaleur, sécheresse, repiquage).",
    items: [
      { name: 'HORTIGRO TOP', image: img('hortigro-top'), tag: 'Acides aminés', desc: "Biostimulant en poudre très concentré en acides aminés libres, pour relancer la croissance et aider la plante à surmonter les périodes de stress.", specs: ['Acides aminés 65 % · Azote (N) 9 %', 'Foliaire : 0,2 à 0,5 g/L', 'Irrigation : 300 g/ha', 'Sachet de 0,5 kg'] },
      { name: 'AMINOVERDE', image: img('aminoverde'), tag: 'Acides aminés', desc: "Biostimulant liquide à base d'acides aminés, en fertigation ou en pulvérisation foliaire, pour soutenir la plante aux stades clés.", specs: ['Acides aminés 12 % · Azote (N) 3 %', 'Fertigation : 5 à 15 L/ha', 'Foliaire : 2 à 4 cc/L', 'Bidons de 5 L, 20 L et 1 000 L'] },
      { name: 'FULMAX', image: img('fulmax'), tag: 'Acides aminés', desc: "Biostimulant foliaire à base d'acides aminés, pour accompagner la croissance végétative et la reprise après un stress.", specs: ['Acides aminés 6 %', 'Foliaire : 2 à 3 cc/L', 'Bidon de 5 L'] },
      { name: 'VASAR', image: img('vasar'), tag: 'Organique', desc: "Biostimulant organique aux propriétés mouillantes, enrichi en acides aminés, qui améliore la couverture et l'efficacité des pulvérisations.", specs: ['Acides aminés 10 %', 'Foliaire : 3 à 5 cc/L', 'Bidon de 5 L'] },
      { name: 'NEOZEN', image: img('neozen'), tag: "Extrait d'algues", desc: "Extrait d'algue Ascophyllum nodosum à effet enracinant : favorise un système racinaire dense, la reprise des jeunes plants et l'assimilation des nutriments.", specs: ['Acide alginique 1,6 %', 'Dose : 2,5 à 10 L/ha', 'Bidons de 1 L et 20 L'] },
    ],
  },
  {
    id: 'engrais-organiques',
    title: 'Engrais organiques et amendements',
    intro: "Pour nourrir la plante et reconstruire la matière organique et la vie des sols ivoiriens.",
    items: [
      { name: 'HORTASTIM', image: img('hortastim'), tag: 'Azote organique', desc: "Engrais azoté organique d'origine végétale, en poudre soluble, pour un apport d'azote rapidement assimilable.", specs: ['Azote (N) organique 12 %', 'Foliaire : 2 g/L', 'Sol / irrigation : 2 à 4 kg/ha', 'Sachet de 1 kg'] },
      { name: 'FERTIORGAN', image: img('fertiorgan'), tag: 'Matière organique', desc: "Engrais organique liquide riche en extraits humiques, qui améliore la structure du sol, la rétention des nutriments et l'activité racinaire.", specs: ['Matière organique 35 %', 'Extraits humiques 35,8 % · K₂O 4 %', 'Dose : 25 à 35 L/ha', 'Bidons de 20 L et 1 000 L'] },
      { name: 'FUMICAR', image: img('fumicar'), tag: 'Amendement', desc: "Amendement organique du sol, utilisable en agriculture biologique (règlement UE 2018/848), appliqué par le système d'irrigation.", specs: ['Irrigation : 15 L/ha', 'Bidons de 1 L, 5 L et 20 L'] },
    ],
  },
  {
    id: 'nutrition',
    title: 'Nutrition et correcteurs de carences',
    intro: "Apports ciblés de potassium, calcium, azote et phosphore pour corriger une carence ou soutenir la floraison, la nouaison et le grossissement des fruits.",
    items: [
      { name: 'K MAX', image: img('k-max'), tag: 'Potassium', desc: "Potassium sous forme de carboxylate, très assimilable, pour le grossissement, la coloration et la qualité des fruits.", specs: ['K₂O 20 %', 'Sol / irrigation : 3 à 5 L/ha', 'Foliaire : 2 à 3 cc/L', 'Bidons de 5 L et 20 L'] },
      { name: 'CALCIO STAR', image: img('calcio-star'), tag: 'Calcium', desc: "Calcium complexé par lignosulfonates, pour prévenir les désordres liés au calcium et renforcer la fermeté des fruits.", specs: ['CaO 8,5 %', 'Foliaire : 2 à 3 cc/L', 'Racinaire : 3 à 5 L/ha', 'Bidons de 5 L et 20 L'] },
      { name: 'SOFOS', image: img('sofos'), tag: 'Azote + phosphore', desc: "Engrais foliaire azoté et phosphoré, pour soutenir l'enracinement, la floraison et les besoins énergétiques de la plante.", specs: ['N 10 % · P₂O₅ 9 %', 'Foliaire : 2 à 5 cc/L', 'Bidon de 5 L'] },
    ],
  },
  {
    id: 'protection',
    title: 'Protection naturelle des cultures',
    intro: "Extraits végétaux et substances naturelles pour protéger les cultures en limitant les produits de synthèse. Respectez toujours l'étiquette et la réglementation en vigueur.",
    items: [
      { name: 'NYLAN PRO', image: img('nylan-pro'), tag: "Extrait d'ortie", desc: "Extrait d'ortie (substance de base) utilisable en agriculture biologique, pour renforcer les défenses naturelles des cultures.", specs: ['Foliaire : 2 à 3 cc/L', 'Bidons de 1 à 5 L'] },
      { name: 'TACONT', image: img('tacont'), tag: 'Urtica', desc: "Substance de base à base d'ortie (Urtica) à action insecticide et fongicide, pour une protection respectueuse de l'environnement.", specs: ['Dose : 3 à 6 ml/L', 'Bidon de 5 L'] },
      { name: 'PIREMAR', image: img('piremar'), tag: 'Pyrèthres naturels', desc: "Insecticide à base de pyrèthres naturels, notamment contre les pucerons sur poivron.", specs: ['Pyréthrines naturelles 2 %', 'Dose : 1,5 L/ha', 'Bidons de 1 L et 5 L'] },
      { name: 'SCAR', image: img('scar'), tag: 'Éliciteur', desc: "Éliciteur à base de chitosane et d'écorce de saule, qui stimule les mécanismes de défense naturels de la plante.", specs: ['Foliaire : 1,5 à 2,5 cc/L', 'Bidons de 1 à 5 L'], warning: 'Ne pas appliquer sur la laitue, la banane ni le bananier.' },
    ],
  },
  {
    id: 'adjuvants',
    title: 'Adjuvant',
    intro: "Pour améliorer l'efficacité des traitements foliaires.",
    items: [
      { name: 'KINSEC', image: img('kinsec'), tag: 'Mouillant', desc: "Adjuvant à base de carboxylate de potassium, mouillant et nettoyant, qui améliore l'étalement et l'adhérence des bouillies sur le feuillage.", specs: ['Dose : 5 à 10 cc/L', 'Bidons de 10 L et 20 L'] },
    ],
  },
];

export const hortalanProductCount = hortalanGroups.reduce((n, g) => n + g.items.length, 0);
