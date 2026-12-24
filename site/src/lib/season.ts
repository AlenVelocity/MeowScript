// The cat wears a hat in December and on New Year's Day, by the visitor's own calendar.

/** Goes in the page as it is, and runs before anything is drawn, so that nobody sees the cat put it on. */
export const dress = `(function(d){if(d.getMonth()===11||d.getMonth()===0&&d.getDate()===1)document.documentElement.dataset.hat=""})(new Date())`;

export const dressed = () => "hat" in document.documentElement.dataset;
