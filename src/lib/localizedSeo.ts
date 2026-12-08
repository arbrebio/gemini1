// Search-optimised <title> and meta description for the English, Spanish
// and Afrikaans versions of the main commercial pages. Keyed by language, then by
// the path without the language prefix (no trailing slash; '' = home).
// Layout.astro uses these instead of the page's own title/description when a
// match exists, so the visible page text is left untouched.
//
// Keep titles <= ~60 characters (the brand is appended only when it fits) and
// descriptions <= 160 characters so Google shows them in full.

type Meta = { title: string; description: string };

const en: Record<string, Meta> = {
  '': { title: 'Greenhouses, Drip Irrigation & Coco Peat Supplier', description: 'Greenhouse construction, Rain Bird drip irrigation, coco peat substrates, organic fertilisers and biostimulants for commercial growers and agribusinesses.' },
  'about': { title: 'About Us: Agronomists & Precision Farming Experts', description: 'Agronomy engineers specialising in greenhouses, Rain Bird irrigation, coco coir substrates and Hortalan organic inputs for professional growers.' },
  'company': { title: 'Precision Agriculture Company | Arbre Bio Africa', description: 'Arbre Bio Africa designs and installs greenhouses, irrigation systems and coco peat growing solutions for farms and agribusinesses across Africa and beyond.' },
  'contact': { title: 'Contact Us for a Free Quote | Arbre Bio Africa', description: 'Get a free quote for your greenhouse, drip irrigation, coco peat or organic fertiliser project. Fast reply on WhatsApp +225 05 00 55 25 25.' },
  'solutions': { title: 'Precision Farming Solutions for Commercial Growers', description: 'Greenhouses, drip and sprinkler irrigation, fertigation, coco peat substrates and organic crop nutrition: complete solutions for commercial growers.' },
  'projects': { title: 'Greenhouse & Irrigation Projects | Arbre Bio Africa', description: 'Explore Arbre Bio Africa projects: greenhouses, drip irrigation networks and fully equipped plantations for growers and agribusinesses.' },
  'success-stories': { title: 'Greenhouse & Irrigation Success Stories | Arbre Bio', description: 'Real results from growers using Arbre Bio Africa greenhouses, drip irrigation and coco peat substrates to raise yields and save water.' },
  'greenhouses': { title: 'Commercial Greenhouse Construction & Installation', description: 'Commercial greenhouse construction: tunnel, multi-span and high-tech greenhouses, turnkey design and installation for hot and humid climates.' },
  'greenhouses/high-tech': { title: 'High-Tech Climate-Controlled Greenhouses', description: 'Tunnel, multi-span, net and high-tech greenhouses with climate control, engineered for heat, humidity and strong winds. Manufacturing and installation.' },
  'greenhouses/accessories': { title: 'Greenhouse Accessories: Film, Insect Net & Profiles', description: 'Greenhouse accessories: UV-stabilised film, insect netting, profiles, fixings and growing equipment. Supply and installation by Arbre Bio Africa.' },
  'irrigation': { title: 'Agricultural Irrigation Systems: Drip & Sprinkler', description: 'Agricultural irrigation design and installation: drip, sprinkler and fertigation from Rain Bird, Netafim and AZUD for vegetables, orchards and plantations.' },
  'irrigation/drip-systems': { title: 'Drip Irrigation Systems: Dripline, Tape & Emitters', description: 'Drip irrigation from Rain Bird, Netafim and AZUD: driplines, drip tape, emitters, fittings and filters for vegetables, greenhouses and orchards. Free quote.' },
  'irrigation/sprinklers': { title: 'Rain Bird Agricultural Sprinklers & Micro-Sprinklers', description: 'Rain Bird agricultural sprinklers: impact, under-canopy and micro-sprinklers plus foggers for orchards, bananas, nurseries and greenhouses.' },
  'irrigation/controllers': { title: 'Rain Bird Irrigation Controllers & Remote Control', description: 'Rain Bird irrigation controllers: ESP-TM2, ST8 WiFi, ESP-LX farm controllers, IQ4 remote management and solenoid valves to automate irrigation.' },
  'substrates': { title: 'Coco Peat, Coco Coir & Growing Media Supplier', description: 'Coco peat, coco coir and growing media for nurseries, greenhouses and hydroponics. Grow bags, blocks and substrates supplied by Arbre Bio Africa.' },
  'substrates/growing-solutions': { title: 'Coco Peat Grow Bags & Hydroponic Substrates', description: 'Premium coco peat grow bags, blocks and substrates for hydroponic and soilless growing of tomatoes, peppers, cucumbers and strawberries.' },
};

const es: Record<string, Meta> = {
  '': { title: 'Invernaderos, Riego por Goteo y Fibra de Coco', description: 'Invernaderos agrícolas, riego por goteo Rain Bird, fibra de coco, fertilizantes orgánicos y bioestimulantes para agricultores en España y Latinoamérica.' },
  'about': { title: 'Quiénes Somos: Arbre Bio Africa, Agricultura de Precisión', description: 'Ingenieros agrónomos especialistas en invernaderos, riego Rain Bird, sustratos de fibra de coco e insumos orgánicos Hortalan para la agricultura profesional.' },
  'company': { title: 'Arbre Bio Africa: Empresa de Agricultura de Precisión', description: 'Invernaderos, sistemas de riego, sustratos de fibra de coco y fertilizantes orgánicos para agricultores y agroindustrias de España y Latinoamérica.' },
  'contact': { title: 'Contacto y Presupuesto Gratis | Arbre Bio Africa', description: 'Pida un presupuesto gratis para su invernadero, riego por goteo, fibra de coco o fertilizantes orgánicos. Respuesta rápida por WhatsApp +225 05 00 55 25 25.' },
  'solutions': { title: 'Soluciones de Agricultura de Precisión', description: 'Invernaderos, riego por goteo y aspersión, fertirrigación, sustratos de coco y nutrición orgánica: soluciones agrícolas completas para España y Latinoamérica.' },
  'projects': { title: 'Proyectos de Invernaderos y Riego por Goteo', description: 'Descubra los proyectos de Arbre Bio Africa: invernaderos, riego por goteo y plantaciones equipadas para productores y agroindustrias.' },
  'success-stories': { title: 'Casos de Éxito en Invernaderos y Riego | Arbre Bio', description: 'Resultados reales de agricultores con los invernaderos, el riego por goteo y los sustratos de fibra de coco de Arbre Bio Africa.' },
  'greenhouses': { title: 'Invernaderos Agrícolas: Construcción e Instalación', description: 'Construcción de invernaderos agrícolas: invernadero túnel, multicapilla y de alta tecnología, llave en mano, para España, Latinoamérica y climas cálidos.' },
  'greenhouses/high-tech': { title: 'Invernaderos de Alta Tecnología con Control de Clima', description: 'Invernaderos túnel, multicapilla, de malla y de alta tecnología con control de clima, diseñados para climas cálidos y húmedos. Fabricación e instalación.' },
  'greenhouses/accessories': { title: 'Accesorios para Invernaderos: Plástico, Malla, Perfiles', description: 'Accesorios para invernaderos: plástico anti-UV, malla antiinsectos, perfiles, fijaciones y equipos de cultivo. Suministro e instalación por Arbre Bio Africa.' },
  'irrigation': { title: 'Sistemas de Riego Agrícola: Goteo y Aspersión', description: 'Riego agrícola por goteo, aspersión y fertirrigación con Rain Bird, Netafim y AZUD para hortalizas, invernaderos y frutales en España y Latinoamérica.' },
  'irrigation/drip-systems': { title: 'Riego por Goteo: Cintas, Goteros y Kits Rain Bird', description: 'Riego por goteo: cintas, líneas de goteo, goteros y filtros Rain Bird, Netafim y AZUD para hortalizas, invernaderos y frutales. Presupuesto gratis.' },
  'irrigation/sprinklers': { title: 'Aspersores Agrícolas Rain Bird', description: 'Aspersores agrícolas Rain Bird: aspersores de impacto, bajo copa, microaspersores y nebulizadores para frutales, plataneras, viveros e invernaderos.' },
  'irrigation/controllers': { title: 'Programadores de Riego Rain Bird', description: 'Programadores de riego Rain Bird: ESP-LX, control a distancia IQ4 y electroválvulas para automatizar el riego por goteo y la aspersión de su explotación.' },
  'substrates': { title: 'Fibra de Coco, Turba de Coco y Sustratos de Cultivo', description: 'Fibra de coco, coco peat y turba de coco: sustratos para viveros, invernaderos y cultivo sin suelo. Suministro y asesoramiento por Arbre Bio Africa.' },
  'substrates/growing-solutions': { title: 'Sustratos de Coco Peat para Cultivo Sin Suelo', description: 'Sacos de cultivo, bloques y coco peat de calidad para cultivo hidropónico y sin suelo: tomate, pimiento, pepino y fresa en invernadero.' },
};

const af: Record<string, Meta> = {
  '': { title: 'Kweekhuise, Druppelbesproeiing en Kokosveen in Suid-Afrika', description: 'Kweekhuisbou, Rain Bird-druppelbesproeiing, kokosveen, organiese kunsmis en biostimulante vir boere en kwekers regoor Suid-Afrika.' },
  'about': { title: 'Oor Ons: Arbre Bio Africa, Presisieboerdery', description: 'Landbou-ingenieurs gespesialiseer in kweekhuise, Rain Bird-besproeiing, kokosveselsubstrate en Hortalan organiese insette vir boere in Suid-Afrika.' },
  'company': { title: 'Arbre Bio Africa: Presisieboerdery in Suid-Afrika', description: 'Kweekhuise, besproeiingstelsels, kokosveselsubstrate en organiese kunsmis vir boere en landbou-ondernemings in Suid-Afrika en die res van Afrika.' },
  'contact': { title: 'Kontak en Gratis Kwotasie | Arbre Bio Africa', description: "Vra 'n gratis kwotasie vir jou kweekhuis, druppelbesproeiing, kokosveen of organiese kunsmis. Vinnige antwoord op WhatsApp +225 05 00 55 25 25." },
  'solutions': { title: 'Presisieboerdery-oplossings vir Suid-Afrika', description: 'Kweekhuise, druppel- en sproeibesproeiing, fertigasie, kokossubstrate en organiese voeding: volledige landbou-oplossings vir Suid-Afrikaanse boere.' },
  'projects': { title: 'Kweekhuis- en Besproeiingsprojekte', description: 'Ontdek Arbre Bio Africa se projekte: kweekhuise, druppelbesproeiing en toegeruste plantasies vir produsente en landbou-ondernemings.' },
  'success-stories': { title: 'Suksesverhale: Kweekhuise en Besproeiing | Arbre Bio', description: 'Werklike resultate van boere met Arbre Bio Africa se kweekhuise, druppelbesproeiing en kokosveselsubstrate.' },
  'greenhouses': { title: 'Kweekhuise in Suid-Afrika: Bou en Installasie', description: 'Bou van landbou-kweekhuise in Suid-Afrika: tonnelkweekhuise, veelspan- en hoëtegnologie-kweekhuise, sleutelklaar vir groente, kruie en blomme.' },
  'greenhouses/high-tech': { title: 'Hoëtegnologie-kweekhuise met Klimaatbeheer', description: 'Tonnel-, veelspan-, net- en hoëtegnologie-kweekhuise met klimaatbeheer vir Suid-Afrikaanse toestande: hitte, hael en wind. Vervaardiging en installasie.' },
  'greenhouses/accessories': { title: 'Kweekhuisbykomstighede: Plastiek, Net, Profiele', description: 'Kweekhuisbykomstighede in Suid-Afrika: UV-bestande plastiek, insektenet, profiele, hegstukke en kweektoerusting. Verskaffing en installasie.' },
  'irrigation': { title: 'Besproeiing in Suid-Afrika: Drup en Sproeiers', description: 'Landboubesproeiing in Suid-Afrika: druppelbesproeiing, sproeiers en fertigasie van Rain Bird, Netafim en AZUD vir groente, kweekhuise en boorde.' },
  'irrigation/drip-systems': { title: 'Druppelbesproeiing in Suid-Afrika: Rain Bird', description: 'Druppelbesproeiing in Suid-Afrika: druppelband, druppellyne, drupers en filters van Rain Bird, Netafim en AZUD vir groente, kweekhuise en boorde.' },
  'irrigation/sprinklers': { title: 'Rain Bird-landbousproeiers in Suid-Afrika', description: 'Rain Bird-landbousproeiers in Suid-Afrika: slagsproeiers, onder-blaredak-sproeiers, mikrosproeiers en misbespuiters vir boorde, kwekerye en kweekhuise.' },
  'irrigation/controllers': { title: 'Rain Bird-besproeiingsbeheerders in Suid-Afrika', description: 'Rain Bird-besproeiingsbeheerders in Suid-Afrika: ESP-LX, IQ4-afstandbeheer en solenoïedkleppe om druppel- en sproeibesproeiing te outomatiseer.' },
  'substrates': { title: 'Kokosveen, Kokosvesel en Groeimedia in Suid-Afrika', description: 'Kokosveen (coco peat), kokosvesel en groeimedia vir kwekerye, kweekhuise en grondlose verbouing in Suid-Afrika. Verskaffing en advies.' },
  'substrates/growing-solutions': { title: 'Kokosveen-groeimedia vir Grondlose Verbouing', description: 'Groeisakke, blokke en premium kokosveen vir hidroponiese en grondlose verbouing in Suid-Afrika: tamaties, soetrissies, komkommers en aarbeie.' },
};

const MAP: Record<string, Record<string, Meta>> = { en, es, af };

/** Localized SEO meta for a page, or undefined when the page keeps its own. */
export function getLocalizedSeo(lang: string, pathname: string): Meta | undefined {
  const table = MAP[lang];
  if (!table) return undefined;
  const key = pathname.replace(/^\/+|\/+$/g, '').replace(new RegExp(`^${lang}(/|$)`), '');
  return table[key];
}
