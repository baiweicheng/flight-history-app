// Regenerate on macOS with the original Swift core (see native-v1.md).
// A synthetic flight only; route, notes, airport IDs and provider IDs are fictitious.
import Foundation

@main enum Fixture {
    static func id(_ i: Int) -> UUID { UUID(uuidString: String(format: "BEEFBABE-ABBA-4AAA-8BBB-%012d", i))! }
    static func main() throws {
        if CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "verify" {
            let backup = try BackupCodec.decode(Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2])))
            guard backup.flights.count == 1, backup.flights[0].id == id(1),
                  backup.flights[0].duration.value == 127.5,
                  backup.flights[0].metricHistory?.first?.corrections.first?.providerFlightID == "SYNTHETIC/LEG42"
            else { throw FlightError.invalidBackup }
            print("Verified native checksum, flight UUID, time correction and archived provider evidence.")
            return
        }
        let t = Date(timeIntervalSinceReferenceDate: 796123456.125)
        let a = Airport(id: "fixture-101", ident: "ZZAA", iata: "AAA", name: "Aéroport / Example", city: "Café", country: "ZZ",
                        latitude: 0.00001, longitude: -73.77, kind: "large_airport", sourceVersion: "fixture-only/v1")
        var b = a; b.id = "fixture-102"; b.iata = "BBB"; b.ident = "ZZBB"; b.name = "Bravo"; b.latitude = 18.125; b.longitude = 11.2
        var c = b; c.id = "fixture-103"; c.iata = nil; c.ident = "ZZCC"; c.name = "Charlie"; c.longitude = 51.5; c.latitude = -0.0
        var f = Flight(id: id(1), origin: a, destination: b, departure: try LocalDate(iso: "2000-02-29"),
                       airline: "Example Air", flightNumber: "ZZ001", notes: " =Example, \"quoted\"\r\n第二行/🙂", now: t)
        f.measurements[0].id = id(2); f.measurements[1].id = id(3)
        var observation = Measurement(value: 123.5, unit: "minutes", basis: .airborne, kind: .observed,
                                      provider: "Example / archive", version: "v1", at: t)
        observation.id = id(4); observation.providerFlightID = "SYNTHETIC/LEG42"; f.corrections = [observation]
        f.reviseRoute(origin: a, destination: c, at: t.addingTimeInterval(12.25))
        f.measurements[0].id = id(5); f.measurements[1].id = id(6)
        var correction = Measurement(value: 127.5, unit: "minutes", basis: .airborne, kind: .userSupplied,
                                     provider: "User", version: "1", at: t.addingTimeInterval(13.25))
        correction.id = id(7); f.corrections = [correction]; f.updatedAt = t.addingTimeInterval(13.25)
        FileHandle.standardOutput.write(try BackupCodec.encode([f], at: t.addingTimeInterval(20)))
    }
}
