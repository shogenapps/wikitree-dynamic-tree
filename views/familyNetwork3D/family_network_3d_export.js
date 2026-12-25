/*
 * 3D Family Network: the exports, as JSON, as a wikitable and as a spreadsheet.
 */

import { dateText, displayName } from "./family_network_3d_data.js";

const LINK_NAMES = { parent: "parent of", spouse: "spouse of", sibling: "sibling of", bio: "linked in biography" };

/** The people to export, group by group and then by year, and the links between them. */
export function exportData(data, groupInfo, groupNames) {
    const wanted = groupNames && new Set(groupNames);
    const order = new Map([...groupInfo.keys()].map((name, i) => [name, i]));
    const place = (p) => order.get(p.group) ?? Infinity; // people who aren't in a group come last
    const profiles = [...data.people.values()]
        .filter((p) => !p.isPrivate && (!wanted || wanted.has(p.group)))
        .sort((a, b) => (place(a) === place(b) ? a.year - b.year : place(a) - place(b)));
    const included = new Set(profiles);
    const nameOf = (id) => data.people.get(Number(id))?.Name || "";
    const people = profiles.map((p) => ({
        id: p.Name,
        name: displayName(p),
        firstName: p.FirstName || p.RealName || "",
        middleName: p.MiddleName || "",
        lastNameAtBirth: p.LastNameAtBirth || "",
        currentLastName: p.LastNameCurrent || "",
        otherLastNames: p.LastNameOther || "",
        gender: p.Gender || "",
        birthDate: dateText(p.BirthDate),
        birthPlace: p.BirthLocation || "",
        deathDate: dateText(p.DeathDate),
        deathPlace: p.DeathLocation || "",
        father: nameOf(p.Father),
        mother: nameOf(p.Mother),
        // Only filled in where they aren't the father and mother above.
        biologicalFather: nameOf(p.BioFather),
        biologicalMother: nameOf(p.BioMother),
        spouses: Object.values(p.Spouses || {})
            .map((s) => nameOf(s.Id))
            .filter(Boolean),
        group: groupInfo.get(p.group)?.label || "",
        number: data.numbers.get(p)?.numbers.join(", ") || "", // ahnentafel or d'Aboville
    }));
    const links = [...data.links.values()]
        .filter((l) => included.has(l.source) && included.has(l.target))
        .map((l) => ({
            from: l.source.Name,
            type: l.nonBiological ? "non-biological parent of" : LINK_NAMES[l.type],
            to: l.target.Name,
        }));
    return { people, links };
}

export function toJson({ people, links }, search) {
    return JSON.stringify(
        { app: "3D Family Network", exported: new Date().toISOString(), search, people, links },
        null,
        2
    );
}

export function toWikitable({ people }) {
    const names = new Map(people.map((p) => [p.id, p.name]));
    // These would be taken for the table's own marks, links or templates.
    const plain = (text) => text.replace(/[|[\]{}]/g, (c) => `&#${c.charCodeAt(0)};`);
    const link = (id) => id && `[[${id}|${plain(names.get(id) || id)}]]`;
    const severalGroups = new Set(people.map((p) => p.group)).size > 1;
    const headings = ["Name", "Birth date", "Birth place", "Death date", "Death place", "Father", "Mother", "Spouses"];
    if (severalGroups) headings.push("Group");
    const numbered = people.some((p) => p.number);
    if (numbered) headings.unshift("No.");
    const rows = people.map((p) => {
        const cells = [
            link(p.id),
            p.birthDate,
            plain(p.birthPlace),
            p.deathDate,
            plain(p.deathPlace),
            link(p.father),
            link(p.mother),
            p.spouses.map(link).join(", "),
        ];
        if (severalGroups) cells.push(plain(p.group));
        if (numbered) cells.unshift(p.number);
        // The space keeps an empty cell, or one starting with a dash, from being read as another mark.
        return `|-\n| ${cells.join(" || ")}`;
    });
    return `{| border="1" class="wikitable sortable"\n! ${headings.join(" !! ")}\n${rows.join("\n")}\n|}\n`;
}

/** Downloads a spreadsheet with a sheet of people and a sheet of links. */
export function downloadSheet({ people, links }, fileName) {
    const headings = {
        id: "WikiTree ID",
        firstName: "First name",
        middleName: "Middle name",
        lastNameAtBirth: "Last name at birth",
        currentLastName: "Current last name",
        otherLastNames: "Other last names",
        gender: "Gender",
        birthDate: "Birth date",
        birthPlace: "Birth place",
        deathDate: "Death date",
        deathPlace: "Death place",
        father: "Father",
        mother: "Mother",
        biologicalFather: "Biological father",
        biologicalMother: "Biological mother",
        spouses: "Spouses",
        group: "Group",
        number: "Number",
    };
    const keys = Object.keys(headings).filter((key) => key !== "number" || people.some((p) => p.number));
    const widths = { id: 18, birthPlace: 40, deathPlace: 40, spouses: 25, group: 30 };
    const rows = people.map((p) => keys.map((key) => (key === "spouses" ? p.spouses.join(", ") : p[key])));
    const peopleSheet = XLSX.utils.aoa_to_sheet([Object.values(headings), ...rows]);
    people.forEach((p, i) => {
        peopleSheet[`A${i + 2}`].l = { Target: `https://www.wikitree.com/wiki/${encodeURIComponent(p.id)}` };
    });
    peopleSheet["!cols"] = keys.map((key) => ({ wch: widths[key] || 16 }));
    peopleSheet["!autofilter"] = { ref: peopleSheet["!ref"] };

    const linksSheet = XLSX.utils.aoa_to_sheet([["From", "Link", "To"], ...links.map((l) => [l.from, l.type, l.to])]);
    linksSheet["!cols"] = [{ wch: 18 }, { wch: 20 }, { wch: 18 }];

    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, peopleSheet, "People");
    XLSX.utils.book_append_sheet(book, linksSheet, "Links");
    XLSX.writeFile(book, fileName);
}
