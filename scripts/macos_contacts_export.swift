#!/usr/bin/env swift

import Contacts
import Foundation

struct ExportFailure: Error, CustomStringConvertible {
    let description: String
}

func authorizationName(_ status: CNAuthorizationStatus) -> String {
    switch status {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not-determined"
    @unknown default: return "unknown"
    }
}

func containerTypeName(_ value: CNContainerType) -> String {
    switch value {
    case .local: return "local"
    case .exchange: return "exchange"
    case .cardDAV: return "carddav"
    case .unassigned: return "unassigned"
    @unknown default: return "unknown"
    }
}

func contactTypeName(_ value: CNContactType) -> String {
    switch value {
    case .person: return "person"
    case .organization: return "organization"
    @unknown default: return "unknown"
    }
}

func localizedLabel(_ label: String?) -> String {
    guard let label else { return "" }
    return CNLabeledValue<NSString>.localizedString(forLabel: label)
}

func dateComponentsJSON(_ value: DateComponents?) -> [String: Any]? {
    guard let value else { return nil }
    var result: [String: Any] = [
        "calendarIdentifier": value.calendar.map {
            String(describing: $0.identifier)
        } ?? "",
        "timeZoneIdentifier": value.timeZone?.identifier ?? "",
        "isLeapMonth": value.isLeapMonth ?? false,
    ]
    let components: [(String, Int?)] = [
        ("era", value.era),
        ("year", value.year),
        ("month", value.month),
        ("day", value.day),
        ("hour", value.hour),
        ("minute", value.minute),
        ("second", value.second),
        ("nanosecond", value.nanosecond),
        ("weekday", value.weekday),
        ("weekdayOrdinal", value.weekdayOrdinal),
        ("quarter", value.quarter),
        ("weekOfMonth", value.weekOfMonth),
        ("weekOfYear", value.weekOfYear),
        ("yearForWeekOfYear", value.yearForWeekOfYear),
    ]
    for (name, component) in components {
        if let component { result[name] = component }
    }
    return result
}

func mediaExtension(_ data: Data) -> String {
    if data.starts(with: [0xFF, 0xD8, 0xFF]) { return "jpg" }
    if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return "png" }
    if data.starts(with: [0x47, 0x49, 0x46, 0x38]) { return "gif" }
    if data.count >= 12,
       String(data: data[4..<12], encoding: .ascii)?.contains("ftyp") == true {
        return "heic"
    }
    return "bin"
}

func writeAsset(
    _ data: Data,
    directory: URL,
    opaqueID: String,
    kind: String
) throws -> [String: Any] {
    let fileName = "\(opaqueID)-\(kind).\(mediaExtension(data))"
    let destination = directory.appendingPathComponent(fileName)
    try data.write(to: destination, options: .atomic)
    return [
        "kind": kind,
        "relativeTemporaryPath": "images/\(fileName)",
        "byteSize": data.count,
    ]
}

func fetchContacts(
    store: CNContactStore,
    predicate: NSPredicate?,
    keys: [CNKeyDescriptor],
    unifyResults: Bool
) throws -> [CNContact] {
    let request = CNContactFetchRequest(keysToFetch: keys)
    request.unifyResults = unifyResults
    request.predicate = predicate
    var contacts: [CNContact] = []
    try store.enumerateContacts(with: request) { contact, _ in
        contacts.append(contact)
    }
    return contacts.sorted { $0.identifier < $1.identifier }
}

func requestedKeyDescriptors() -> [(String, CNKeyDescriptor)] {
    return [
        ("identifier", CNContactIdentifierKey as CNKeyDescriptor),
        ("contactType", CNContactTypeKey as CNKeyDescriptor),
        ("namePrefix", CNContactNamePrefixKey as CNKeyDescriptor),
        ("givenName", CNContactGivenNameKey as CNKeyDescriptor),
        ("middleName", CNContactMiddleNameKey as CNKeyDescriptor),
        ("familyName", CNContactFamilyNameKey as CNKeyDescriptor),
        ("previousFamilyName", CNContactPreviousFamilyNameKey as CNKeyDescriptor),
        ("nameSuffix", CNContactNameSuffixKey as CNKeyDescriptor),
        ("nickname", CNContactNicknameKey as CNKeyDescriptor),
        ("phoneticGivenName", CNContactPhoneticGivenNameKey as CNKeyDescriptor),
        ("phoneticMiddleName", CNContactPhoneticMiddleNameKey as CNKeyDescriptor),
        ("phoneticFamilyName", CNContactPhoneticFamilyNameKey as CNKeyDescriptor),
        ("organizationName", CNContactOrganizationNameKey as CNKeyDescriptor),
        ("phoneticOrganizationName", CNContactPhoneticOrganizationNameKey as CNKeyDescriptor),
        ("departmentName", CNContactDepartmentNameKey as CNKeyDescriptor),
        ("jobTitle", CNContactJobTitleKey as CNKeyDescriptor),
        ("phoneNumbers", CNContactPhoneNumbersKey as CNKeyDescriptor),
        ("emailAddresses", CNContactEmailAddressesKey as CNKeyDescriptor),
        ("postalAddresses", CNContactPostalAddressesKey as CNKeyDescriptor),
        ("dates", CNContactDatesKey as CNKeyDescriptor),
        ("urlAddresses", CNContactUrlAddressesKey as CNKeyDescriptor),
        ("contactRelations", CNContactRelationsKey as CNKeyDescriptor),
        ("socialProfiles", CNContactSocialProfilesKey as CNKeyDescriptor),
        ("instantMessageAddresses", CNContactInstantMessageAddressesKey as CNKeyDescriptor),
        ("birthday", CNContactBirthdayKey as CNKeyDescriptor),
        ("nonGregorianBirthday", CNContactNonGregorianBirthdayKey as CNKeyDescriptor),
        ("note", CNContactNoteKey as CNKeyDescriptor),
        ("imageData", CNContactImageDataKey as CNKeyDescriptor),
        ("thumbnailImageData", CNContactThumbnailImageDataKey as CNKeyDescriptor),
        ("imageDataAvailable", CNContactImageDataAvailableKey as CNKeyDescriptor),
    ]
}

func availableKeys(
    store: CNContactStore
) -> (
    readable: [(String, CNKeyDescriptor)],
    unavailable: [[String: String]]
) {
    var readable: [(String, CNKeyDescriptor)] = []
    var unavailable: [[String: String]] = []
    for candidate in requestedKeyDescriptors() {
        do {
            _ = try fetchContacts(
                store: store,
                predicate: nil,
                keys: [
                    CNContactIdentifierKey as CNKeyDescriptor,
                    candidate.1,
                ],
                unifyResults: true
            )
            readable.append(candidate)
        } catch {
            unavailable.append([
                "key": candidate.0,
                "reason": String(describing: error),
            ])
        }
    }
    return (readable, unavailable)
}

func contactJSON(
    contact: CNContact,
    opaqueID: String,
    view: String,
    containerIdentifier: String?,
    extractionTimestamp: String,
    readableNames: Set<String>,
    vcardDirectory: URL,
    imageDirectory: URL
) -> [String: Any] {
    func available(_ name: String) -> Bool {
        return readableNames.contains(name)
    }
    var warnings: [String] = []
    var result: [String: Any] = [
        "schemaVersion": 1,
        "opaqueRecordId": opaqueID,
        "frameworkIdentifier": contact.identifier,
        "view": view,
        "containerIdentifiers": containerIdentifier.map { [$0] } ?? [],
        "extractionTimestamp": extractionTimestamp,
        "publicFieldAvailability": [
            "requested": Array(readableNames).sorted(),
            "readableForRecord": Array(readableNames).filter {
                contact.isKeyAvailable($0)
            }.sorted(),
        ],
    ]

    if available("contactType") {
        result["contactType"] = contactTypeName(contact.contactType)
    }
    let scalarFields: [(String, Bool, String)] = [
        ("namePrefix", available("namePrefix"), contact.namePrefix),
        ("givenName", available("givenName"), contact.givenName),
        ("middleName", available("middleName"), contact.middleName),
        ("familyName", available("familyName"), contact.familyName),
        ("previousFamilyName", available("previousFamilyName"), contact.previousFamilyName),
        ("nameSuffix", available("nameSuffix"), contact.nameSuffix),
        ("nickname", available("nickname"), contact.nickname),
        ("phoneticGivenName", available("phoneticGivenName"), contact.phoneticGivenName),
        ("phoneticMiddleName", available("phoneticMiddleName"), contact.phoneticMiddleName),
        ("phoneticFamilyName", available("phoneticFamilyName"), contact.phoneticFamilyName),
        ("organizationName", available("organizationName"), contact.organizationName),
        ("phoneticOrganizationName", available("phoneticOrganizationName"), contact.phoneticOrganizationName),
        ("departmentName", available("departmentName"), contact.departmentName),
        ("jobTitle", available("jobTitle"), contact.jobTitle),
        ("note", available("note"), contact.note),
    ]
    for (name, isAvailable, value) in scalarFields {
        if isAvailable { result[name] = value }
    }

    result["displayLabel"] =
        CNContactFormatter.string(from: contact, style: .fullName) ?? ""

    if available("phoneNumbers") {
        result["phoneNumbers"] = contact.phoneNumbers.enumerated().map {
            index, row in
            [
                "order": index,
                "rawValue": row.value.stringValue,
                "label": row.label ?? "",
                "localizedLabel": localizedLabel(row.label),
            ] as [String: Any]
        }
    }
    if available("emailAddresses") {
        result["emailAddresses"] = contact.emailAddresses.enumerated().map {
            index, row in
            [
                "order": index,
                "rawValue": row.value as String,
                "label": row.label ?? "",
                "localizedLabel": localizedLabel(row.label),
            ] as [String: Any]
        }
    }
    if available("urlAddresses") {
        result["urlAddresses"] = contact.urlAddresses.enumerated().map {
            index, row in
            [
                "order": index,
                "rawValue": row.value as String,
                "label": row.label ?? "",
                "localizedLabel": localizedLabel(row.label),
            ] as [String: Any]
        }
    }
    if available("postalAddresses") {
        result["postalAddresses"] = contact.postalAddresses.enumerated().map {
            index, row in
            let value = row.value
            return [
                "order": index,
                "label": row.label ?? "",
                "localizedLabel": localizedLabel(row.label),
                "street": value.street,
                "subLocality": value.subLocality,
                "city": value.city,
                "subAdministrativeArea": value.subAdministrativeArea,
                "state": value.state,
                "postalCode": value.postalCode,
                "country": value.country,
                "isoCountryCode": value.isoCountryCode,
                "formattedAddress": CNPostalAddressFormatter.string(
                    from: value,
                    style: .mailingAddress
                ),
            ] as [String: Any]
        }
    }
    if available("dates") {
        result["dates"] = contact.dates.enumerated().map { index, row in
            [
                "order": index,
                "label": row.label ?? "",
                "localizedLabel": localizedLabel(row.label),
                "components": dateComponentsJSON(row.value as DateComponents)
                    ?? [:],
            ] as [String: Any]
        }
    }
    if available("birthday") {
        result["birthday"] = dateComponentsJSON(contact.birthday)
    }
    if available("nonGregorianBirthday") {
        result["nonGregorianBirthday"] =
            dateComponentsJSON(contact.nonGregorianBirthday)
    }
    if available("contactRelations") {
        result["contactRelations"] = contact.contactRelations.enumerated().map {
            index, row in
            [
                "order": index,
                "label": row.label ?? "",
                "localizedLabel": localizedLabel(row.label),
                "name": row.value.name,
            ] as [String: Any]
        }
    }
    if available("socialProfiles") {
        result["socialProfiles"] = contact.socialProfiles.enumerated().map {
            index, row in
            [
                "order": index,
                "label": row.label ?? "",
                "localizedLabel": localizedLabel(row.label),
                "urlString": row.value.urlString,
                "username": row.value.username,
                "userIdentifier": row.value.userIdentifier,
                "service": row.value.service,
            ] as [String: Any]
        }
    }
    if available("instantMessageAddresses") {
        result["instantMessageAddresses"] =
            contact.instantMessageAddresses.enumerated().map { index, row in
                [
                    "order": index,
                    "label": row.label ?? "",
                    "localizedLabel": localizedLabel(row.label),
                    "username": row.value.username,
                    "service": row.value.service,
                ] as [String: Any]
            }
    }

    var imageReferences: [[String: Any]] = []
    if available("imageData"), let data = contact.imageData {
        do {
            imageReferences.append(
                try writeAsset(
                    data,
                    directory: imageDirectory,
                    opaqueID: opaqueID,
                    kind: "original"
                )
            )
        } catch {
            warnings.append("original-image-write-failed")
        }
    }
    if available("thumbnailImageData"),
       let thumbnail = contact.thumbnailImageData,
       thumbnail != contact.imageData {
        do {
            imageReferences.append(
                try writeAsset(
                    thumbnail,
                    directory: imageDirectory,
                    opaqueID: opaqueID,
                    kind: "thumbnail"
                )
            )
        } catch {
            warnings.append("thumbnail-image-write-failed")
        }
    }
    result["imageDataAvailable"] =
        available("imageDataAvailable") && contact.imageDataAvailable
    result["imageReferences"] = imageReferences

    do {
        let vcard = try CNContactVCardSerialization.data(with: [contact])
        let fileName = "\(opaqueID).vcf"
        try vcard.write(
            to: vcardDirectory.appendingPathComponent(fileName),
            options: .atomic
        )
        result["vcardReference"] = [
            "relativeTemporaryPath": "vcards/\(fileName)",
            "byteSize": vcard.count,
        ]
    } catch {
        result["vcardReference"] = NSNull()
        warnings.append("framework-vcard-serialization-failed")
    }
    result["warnings"] = warnings
    return result
}

func requestContactsAccess(_ store: CNContactStore) -> Bool {
    let semaphore = DispatchSemaphore(value: 0)
    var granted = false
    store.requestAccess(for: .contacts) { value, _ in
        granted = value
        semaphore.signal()
    }
    semaphore.wait()
    return granted
}

let arguments = CommandLine.arguments
guard let outputIndex = arguments.firstIndex(of: "--output"),
      outputIndex + 1 < arguments.count else {
    fputs("Usage: macos_contacts_export.swift --output <directory> [--request-access]\n", stderr)
    exit(2)
}

let outputURL = URL(fileURLWithPath: arguments[outputIndex + 1])
let requestAccess = arguments.contains("--request-access")
let store = CNContactStore()
var status = CNContactStore.authorizationStatus(for: .contacts)
if status == .notDetermined && requestAccess {
    _ = requestContactsAccess(store)
    status = CNContactStore.authorizationStatus(for: .contacts)
}
guard status == .authorized else {
    let result: [String: Any] = [
        "version": 1,
        "authorizationState": authorizationName(status),
        "frameworkAvailable": true,
        "unifiedContacts": [],
        "rawContacts": [],
        "containers": [],
        "groups": [],
        "requestedKeys": requestedKeyDescriptors().map { $0.0 },
        "readableKeys": [],
        "unavailableKeys": [],
        "warnings": ["contacts-authorization-incomplete"],
    ]
    try FileManager.default.createDirectory(
        at: outputURL,
        withIntermediateDirectories: true
    )
    let data = try JSONSerialization.data(
        withJSONObject: result,
        options: [.prettyPrinted, .sortedKeys]
    )
    try data.write(
        to: outputURL.appendingPathComponent("framework-export.json"),
        options: .atomic
    )
    exit(3)
}

try FileManager.default.createDirectory(
    at: outputURL,
    withIntermediateDirectories: true
)
let vcardDirectory = outputURL.appendingPathComponent("vcards")
let imageDirectory = outputURL.appendingPathComponent("images")
try FileManager.default.createDirectory(
    at: vcardDirectory,
    withIntermediateDirectories: true
)
try FileManager.default.createDirectory(
    at: imageDirectory,
    withIntermediateDirectories: true
)

let availability = availableKeys(store: store)
let readableNames = Set(availability.readable.map { $0.0 })
let readableKeys = availability.readable.map { $0.1 }
let extractionTimestamp = ISO8601DateFormatter().string(from: Date())
var warnings: [String] = []

let unifiedContacts: [CNContact]
do {
    unifiedContacts = try fetchContacts(
        store: store,
        predicate: nil,
        keys: readableKeys,
        unifyResults: true
    )
} catch {
    throw ExportFailure(
        description: "Combined unified Contacts fetch failed: \(error)"
    )
}

let containers = try store.containers(matching: nil).sorted {
    $0.identifier < $1.identifier
}
var rawRows: [[String: Any]] = []
var containerRows: [[String: Any]] = []
var groupRows: [[String: Any]] = []
var rawOrdinal = 1

for container in containers {
    let predicate = CNContact.predicateForContactsInContainer(
        withIdentifier: container.identifier
    )
    let contacts: [CNContact]
    do {
        contacts = try fetchContacts(
            store: store,
            predicate: predicate,
            keys: readableKeys,
            unifyResults: false
        )
    } catch {
        warnings.append("raw-container-fetch-failed")
        continue
    }
    containerRows.append([
        "identifier": container.identifier,
        "name": container.name,
        "type": containerTypeName(container.type),
        "rawContactCount": contacts.count,
    ])
    for contact in contacts {
        let opaqueID = String(format: "RawContact-%06d", rawOrdinal)
        rawOrdinal += 1
        rawRows.append(
            contactJSON(
                contact: contact,
                opaqueID: opaqueID,
                view: "raw",
                containerIdentifier: container.identifier,
                extractionTimestamp: extractionTimestamp,
                readableNames: readableNames,
                vcardDirectory: vcardDirectory,
                imageDirectory: imageDirectory
            )
        )
    }
    let groups = try store.groups(
        matching: CNGroup.predicateForGroupsInContainer(
            withIdentifier: container.identifier
        )
    ).sorted { $0.identifier < $1.identifier }
    for group in groups {
        var memberIdentifiers: [String] = []
        do {
            let members = try fetchContacts(
                store: store,
                predicate: CNContact.predicateForContactsInGroup(
                    withIdentifier: group.identifier
                ),
                keys: [CNContactIdentifierKey as CNKeyDescriptor],
                unifyResults: false
            )
            memberIdentifiers = members.map { $0.identifier }.sorted()
        } catch {
            warnings.append("group-membership-fetch-failed")
        }
        groupRows.append([
            "identifier": group.identifier,
            "name": group.name,
            "containerIdentifier": container.identifier,
            "memberFrameworkIdentifiers": memberIdentifiers,
        ])
    }
}

let unifiedRows = unifiedContacts.enumerated().map { index, contact in
    contactJSON(
        contact: contact,
        opaqueID: String(format: "UnifiedContact-%06d", index + 1),
        view: "unified",
        containerIdentifier: nil,
        extractionTimestamp: extractionTimestamp,
        readableNames: readableNames,
        vcardDirectory: vcardDirectory,
        imageDirectory: imageDirectory
    )
}

let result: [String: Any] = [
    "version": 1,
    "authorizationState": authorizationName(status),
    "frameworkAvailable": true,
    "extractionTimestamp": extractionTimestamp,
    "requestedKeys": requestedKeyDescriptors().map { $0.0 },
    "readableKeys": availability.readable.map { $0.0 },
    "unavailableKeys": availability.unavailable,
    "unifiedContacts": unifiedRows,
    "rawContacts": rawRows,
    "containers": containerRows,
    "groups": groupRows,
    "rawToUnifiedLinkage": [
        "available": false,
        "reason": "The public Contacts API does not expose a complete raw-to-unified linkage.",
    ],
    "warnings": warnings,
]
let data = try JSONSerialization.data(
    withJSONObject: result,
    options: [.prettyPrinted, .sortedKeys]
)
try data.write(
    to: outputURL.appendingPathComponent("framework-export.json"),
    options: .atomic
)
print(
    String(
        data: try JSONSerialization.data(
            withJSONObject: [
                "authorizationState": authorizationName(status),
                "unifiedContactCount": unifiedRows.count,
                "rawContactCount": rawRows.count,
                "containerCount": containerRows.count,
                "groupCount": groupRows.count,
            ],
            options: [.sortedKeys]
        ),
        encoding: .utf8
    )!
)
