export function premiumCentreInfo(centre: { name: string; city: string; region: string }) {
  return {
    kind: "GENERAL_PREPARATION" as const,
    disclaimer: {
      en: "General preparation guidance for this centre's practice routes, not official examiner criteria, local failure statistics or guaranteed exam routes. Follow current signs and your instructor. Confirm exam procedures directly with the centre.",
      nl: "Algemene voorbereiding voor de oefenroutes van dit centrum, geen officiële beoordelingscriteria, lokale faalstatistieken of gegarandeerde examenroutes. Volg actuele borden en je instructeur. Bevestig examenprocedures bij het centrum.",
    },
    sections: [
      { key: "expect", title: { en: "What to expect", nl: "Wat te verwachten" }, text: { en: `Check the start and finish in ${centre.name}. The meeting point may differ from the exam entrance.`, nl: `Bekijk de start en finish in ${centre.name}. Het vertrekpunt kan verschillen van de exameningang.` } },
      { key: "tips", title: { en: "Before driving", nl: "Voor vertrek" }, text: { en: "Preview the route and set up navigation while parked.", nl: "Bekijk de route en stel de navigatie in terwijl je geparkeerd staat." } },
      { key: "focus", title: { en: "With your instructor", nl: "Met je instructeur" }, text: { en: "Choose one skill to practise together, such as observation or lane positioning.", nl: "Kies samen één oefendoel, zoals kijkgedrag of positie op de weg." } },
      { key: "mistakes", title: { en: "Common mistakes", nl: "Veelgemaakte fouten" }, text: { en: "After parking, reflect on any missed signs or rushed lane changes.", nl: "Denk na het parkeren na over gemiste borden of gehaaste rijstrookwissels." } },
    ],
  };
}
