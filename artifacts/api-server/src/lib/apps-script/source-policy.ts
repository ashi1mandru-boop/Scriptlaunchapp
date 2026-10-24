// Keep the early repair and final deployment guard in agreement. This is a
// conservative source check, not a security sandbox or complete static analysis.
export function publicStorageViolations(source: string) {
  return [...new Set(source.match(/\b(?:SpreadsheetApp|DriveApp|Drive|GmailApp|MailApp|CalendarApp|DocumentApp|FormApp|SlidesApp|ContactsApp|ScriptApp|UrlFetchApp|Session|PropertiesService|initializeProjectData|getProjectDataSheetLink)\b/g) ?? [])];
}
