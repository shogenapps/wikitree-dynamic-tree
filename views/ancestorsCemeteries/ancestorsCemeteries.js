// Application the get the cemeteries where Ancestors are buried and place in a list.
// Created By: Kohn-970

/* 
TODO:
1.  Add function to allow people to select depth of ancestors.
2.  Have app check other areas for information about cemeteries.
*/

window.AncestorsCemeteriesView = class AncestorsCemeteriesView extends View {
    static APP_ID = "Cemeteries";
        
    meta() {
        return {
            title: "Ancestors Cemeteries",
            description: "App to return where ancestors are buried.",
            params: ["ancestors"],
        };
    }

    async init(container_selector, person_id) {
        try {
            const [, resultByKey, people] = await WikiTreeAPI.getPeople(
                AncestorsCemeteriesView.APP_ID,
                person_id,
                CEMETERY_FIELDS,
                { ancestors: 5, resolveRedirect: 1 }
            );

            // Profiles we aren't allowed to see come back without a Name, so there is nothing to list for them.
            const visiblePeople = Object.values(people || {}).filter((person) => person.Name);
            if (visiblePeople.length == 0) {
                const reason = resultByKey?.[person_id]?.status || "No ancestors were found for this profile.";
                wtViewRegistry.showError(`Could not list cemeteries: ${reason}`);
                return;
            }

            document.querySelector(container_selector).appendChild(generateTable(visiblePeople));
            new DataTable("#cemeteriesTable");
        } catch (err) {
            console.error("Ancestors Cemeteries:", err);
            wtViewRegistry.showError("Could not load the ancestors from WikiTree. Please try again later.");
        }
    }
};

const CEMETERY_FIELDS = ["Name", "LastNameAtBirth", "FirstName", "Categories"];

function findCemetery(data) {
    let searchWords = ['burial', 'cemetery', 'memorial', 'gardens', 'park', 'potters', 'field']
    const regex = new RegExp(searchWords.join("|"), "i");  // 'i' for case-insensitive        
    const matchedWords = data.filter(word => regex.test(word));
    let result = JSON.stringify(matchedWords);
    result = result.replace(/[_]/g, ' ').replace(/[\[\]\'\"]/g, '');

    return result;
}


function generateTable(data) {
    // console.log(data);
    // creates a <table> element and a <tbody> element
    let tbl = document.createElement("table");
    tbl.id = 'cemeteriesTable';
    let caption = tbl.createCaption();
    caption.textContent = "Ancestors Cemeteries";

    const tblBody = document.createElement("tbody");
    
    // create table header
    const thead = document.createElement("thead");
    const headerRow = document.createElement('tr');
    const headers = CEMETERY_FIELDS;

    headers.forEach(header => {
        const th = document.createElement('th');
        
        if (header == 'Name') {
            header = 'WikiTree ID';
        }
        else if (header == 'LastNameAtBirth') {
            header = 'Last Name';
        } 
        else if (header == 'FirstName') {
            header = 'First Name';
        }
        else if (header == 'Categories') {
            header = 'Cemetery';
        }


        th.textContent = header.charAt(0).toUpperCase() + header.slice(1); // Capitalize the first letter
        headerRow.appendChild(th);
    });

    thead.appendChild(headerRow);
    tbl.appendChild(thead);

    data.forEach(item => {
        const row = document.createElement('tr');
               
        headers.forEach(header => {
            const td = document.createElement('td');
            if (header == "Categories") {
                const cemetery = findCemetery(item[header] || []);
                // console.log(cemetery);
                // console.log(cemetery.length)
                if (cemetery.length > 1) {
                    td.textContent = cemetery;
                }
                else {
                    td.textContent = "NA";
                }
            } else if (header == "Name") {
                const person = item[header];                
                const url = "https://www.wikitree.com/wiki/" + person;
                td.innerHTML = `<a href="${url}">${person}</a>`;                  
            }
            else {
                td.textContent = item[header] ?? "";
            }            
            row.appendChild(td);
        });
        tblBody.appendChild(row);
    });
  
    // put the <tbody> in the <table>
    tbl.appendChild(tblBody);
    // appends <table> into <body>
    document.body.appendChild(tbl);
    // sets the border attribute of tbl to '2'
    tbl.setAttribute("border", "2");  

    return tbl;
}
  
  
