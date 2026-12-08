/**
 * How a student runs a what-if audit in myPAWS. Follows the Office of the University Registrar's
 * degree audit guide ("What If Audit (ie select a different program)"). Used by the tab and the chat tool.
 */
export const WHAT_IF_STEPS = [
  'In Student Hub, open My Degree Audit.',
  'Choose "Select a Different Program", then pick the college, major, degree and catalog year you are considering.',
  'Click "Run Different Program". This does not change your declared program.',
  'Open the finished audit, save it as a PDF (or save the page as HTML), and upload it in the Change of major tool.',
] as const;

export const CHANGE_OF_MAJOR_POLICY_URL = 'https://catalog.northeastern.edu/undergraduate/academic-policies-procedures/degrees-majors-minors/';
