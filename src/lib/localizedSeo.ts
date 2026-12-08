// Search-optimised <title> and meta description for the Spanish and
// Afrikaans versions of the main commercial pages. Keyed by language, then by
// the path without the language prefix (no trailing slash; '' = home).
// Layout.astro uses these instead of the page's own title/description when a
// match exists, so the visible page text is left untouched.
//
// Keep titles <= ~60 characters (the brand is appended only when it fits) and
// descriptions <= 160 characters so Google shows them in full.

type Meta = { title: string; description: string };

const es: Record<string, Meta> = {
  '': { title: 'Invernaderos, Riego por Goteo y Fibra de Coco en África', description: 'Arbre Bio Africa, Abidjan: construcción de invernaderos, riego por goteo Rain Bird, fibra de coco, fertilizantes orgánicos y bioestimulantes para África.' },
  'about': { title: 'Quiénes Somos: Arbre Bio Africa, Abidjan, Costa de Marfil', description: 'Ingenieros agrónomos especialistas en invernaderos, riego Rain Bird, sustratos de fibra de coco e insumos orgánicos Hortalan para la agricultura africana.' },
  'company': { title: 'Arbre Bio Africa: Empresa de Agricultura de Precisión', description: 'Conozca Arbre Bio Africa: invernaderos, sistemas de riego, sustratos de fibra de coco y fertilizantes orgánicos para agricultores y agroindustrias de África.' },
  'contact': { title: 'Contacto y Presupuesto Gratis | Arbre Bio Africa', description: 'Pida un presupuesto gratis para su invernadero, riego por goteo, fibra de coco o fertilizantes orgánicos. Arbre Bio Africa, Abidjan. WhatsApp +225 05 00 55 25 25.' },
  'solutions': { title: 'Soluciones de Agricultura de Precisión en África', description: 'Invernaderos, riego por goteo y aspersión, fertirrigación, sustratos de coco y nutrición orgánica: soluciones agrícolas completas adaptadas al clima tropical.' },
  'projects': { title: 'Proyectos de Invernaderos y Riego en África', description: 'Descubra los proyectos de Arbre Bio Africa: invernaderos, riego por goteo y plantaciones equipadas para productores y agroindustrias en África Occidental.' },
  'success-stories': { title: 'Casos de Éxito en Invernaderos y Riego | Arbre Bio', description: 'Resultados reales de agricultores en África con los invernaderos, el riego por goteo y los sustratos de fibra de coco de Arbre Bio Africa.' },
  'greenhouses': { title: 'Invernaderos Agrícolas en África: Construcción', description: 'Construcción de invernaderos agrícolas en África: invernadero túnel, multicapilla y alta tecnología, llave en mano y adaptados al clima tropical.' },
  'greenhouses/high-tech': { title: 'Invernaderos de Alta Tecnología para Clima Tropical', description: 'Invernaderos túnel, multicapilla, de malla y de alta tecnología con control de clima, diseñados para el calor y la humedad de África. Fabricación e instalación.' },
  'greenhouses/accessories': { title: 'Accesorios para Invernaderos: Plástico, Malla, Perfiles', description: 'Accesorios para invernaderos: plástico anti-UV, malla antiinsectos, perfiles, fijaciones y equipos de cultivo. Suministro e instalación por Arbre Bio Africa.' },
  'irrigation': { title: 'Sistemas de Riego Agrícola en África: Goteo y Aspersión', description: 'Riego agrícola en África: riego por goteo, aspersión y fertirrigación Rain Bird, Netafim y AZUD para hortalizas, invernaderos y plantaciones. Presupuesto gratis.' },
  'irrigation/drip-systems': { title: 'Riego por Goteo: Cintas, Goteros y Kits Rain Bird', description: 'Riego por goteo en África: cintas, líneas de goteo, goteros y filtros Rain Bird, Netafim y AZUD para hortalizas, invernaderos y frutales. Presupuesto gratis.' },
  'irrigation/sprinklers': { title: 'Aspersores Agrícolas Rain Bird en África', description: 'Aspersores agrícolas Rain Bird: aspersores de impacto, bajo copa, microaspersores y nebulizadores para bananeras, frutales, viveros e invernaderos.' },
  'irrigation/controllers': { title: 'Programadores de Riego Rain Bird en África', description: 'Programadores de riego Rain Bird: ESP-LX, control a distancia IQ4 y electroválvulas para automatizar el riego por goteo y la aspersión de su explotación.' },
  'substrates': { title: 'Fibra de Coco, Turba de Coco y Sustratos en África', description: 'Fibra de coco, coco peat y turba de coco: sustratos para viveros, invernaderos y cultivo sin suelo en África. Suministro y asesoramiento por Arbre Bio Africa.' },
  'substrates/growing-solutions': { title: 'Sustratos de Coco Peat para Cultivo Sin Suelo', description: 'Sacos de cultivo, bloques y coco peat de calidad para cultivo hidropónico y sin suelo: tomate, pimiento, pepino y fresa en invernadero.' },
};

const af: Record<string, Meta> = {
  '': { title: 'Kweekhuise, Druppelbesproeiing en Kokosveen in Afrika', description: 'Arbre Bio Africa, Abidjan: kweekhuisbou, Rain Bird-druppelbesproeiing, kokosveen, organiese kunsmis en biostimulante vir boere regoor Afrika.' },
  'about': { title: 'Oor Ons: Arbre Bio Africa, Abidjan, Ivoorkus', description: 'Landbou-ingenieurs gespesialiseer in kweekhuise, Rain Bird-besproeiing, kokosveselsubstrate en Hortalan organiese insette vir Afrika-landbou.' },
  'company': { title: 'Arbre Bio Africa: Presisieboerdery-maatskappy', description: 'Leer Arbre Bio Africa ken: kweekhuise, besproeiingstelsels, kokosveselsubstrate en organiese kunsmis vir boere en landbou-ondernemings in Afrika.' },
  'contact': { title: 'Kontak en Gratis Kwotasie | Arbre Bio Africa', description: "Vra 'n gratis kwotasie vir jou kweekhuis, druppelbesproeiing, kokosveen of organiese kunsmis. Arbre Bio Africa, Abidjan. WhatsApp +225 05 00 55 25 25." },
  'solutions': { title: 'Presisieboerdery-oplossings vir Afrika', description: 'Kweekhuise, druppel- en sproeibesproeiing, fertigasie, kokossubstrate en organiese voeding: volledige landbou-oplossings vir die tropiese klimaat.' },
  'projects': { title: 'Kweekhuis- en Besproeiingsprojekte in Afrika', description: 'Ontdek Arbre Bio Africa se projekte: kweekhuise, druppelbesproeiing en toegeruste plantasies vir produsente en landbou-ondernemings in Wes-Afrika.' },
  'success-stories': { title: 'Suksesverhale: Kweekhuise en Besproeiing | Arbre Bio', description: 'Werklike resultate van boere in Afrika met Arbre Bio Africa se kweekhuise, druppelbesproeiing en kokosveselsubstrate.' },
  'greenhouses': { title: 'Landbou-kweekhuise in Afrika: Bou en Installasie', description: 'Bou van landbou-kweekhuise in Afrika: tonnelkweekhuise, veelspan- en hoëtegnologie-kweekhuise, sleutelklaar en aangepas vir die tropiese klimaat.' },
  'greenhouses/high-tech': { title: 'Hoëtegnologie-kweekhuise vir Tropiese Klimaat', description: 'Tonnel-, veelspan-, net- en hoëtegnologie-kweekhuise met klimaatbeheer, ontwerp vir die hitte en humiditeit van Afrika. Vervaardiging en installasie.' },
  'greenhouses/accessories': { title: 'Kweekhuisbykomstighede: Plastiek, Net, Profiele', description: "Kweekhuisbykomstighede: UV-bestande plastiek, insektenet, profiele, hegstukke en kweektoerusting. Verskaffing en installasie deur Arbre Bio Africa." },
  'irrigation': { title: 'Landboubesproeiing in Afrika: Drup en Sproeiers', description: 'Landboubesproeiing in Afrika: druppelbesproeiing, sproeiers en fertigasie van Rain Bird, Netafim en AZUD vir groente, kweekhuise en plantasies.' },
  'irrigation/drip-systems': { title: 'Druppelbesproeiing: Druppelband en Drupers van Rain Bird', description: 'Druppelbesproeiing in Afrika: druppelband, druppellyne, drupers en filters van Rain Bird, Netafim en AZUD vir groente, kweekhuise en boorde. Gratis kwotasie.' },
  'irrigation/sprinklers': { title: 'Rain Bird-landbousproeiers in Afrika', description: 'Rain Bird-landbousproeiers: slagsproeiers, onder-blaredak-sproeiers, mikrosproeiers en misbespuiters vir piesangs, boorde, kwekerye en kweekhuise.' },
  'irrigation/controllers': { title: 'Rain Bird-besproeiingsbeheerders in Afrika', description: 'Rain Bird-besproeiingsbeheerders: ESP-LX, IQ4-afstandbeheer en solenoïedkleppe om druppel- en sproeibesproeiing op jou plaas te outomatiseer.' },
  'substrates': { title: 'Kokosveen, Kokosvesel en Groeimedia in Afrika', description: 'Kokosveen (coco peat), kokosvesel en groeimedia vir kwekerye, kweekhuise en grondlose verbouing in Afrika. Verskaffing en advies deur Arbre Bio Africa.' },
  'substrates/growing-solutions': { title: 'Kokosveen-groeimedia vir Grondlose Verbouing', description: 'Groeisakke, blokke en premium kokosveen vir hidroponiese en grondlose verbouing: tamaties, soetrissies, komkommers en aarbeie in kweekhuise.' },
};

const MAP: Record<string, Record<string, Meta>> = { es, af };

/** Localized SEO meta for a page, or undefined when the page keeps its own. */
export function getLocalizedSeo(lang: string, pathname: string): Meta | undefined {
  const table = MAP[lang];
  if (!table) return undefined;
  const key = pathname.replace(/^\/+|\/+$/g, '').replace(new RegExp(`^${lang}(/|$)`), '');
  return table[key];
}
