package br.com.gameloop.estoquesimples.data;

/** Caminhão: cadastro opcional, ligado às saídas. */
public final class Vehicle {

    public final String uuid;
    public final String name;
    public final String plate;
    /** Quanto aguenta, em kg; nulo = sem limite informado. */
    public final Double maxWeightKg;
    public final String note;
    /** Último "Começar nova carga" (millis), ou 0. */
    public final long loadStartedAt;
    /** A carga em aberto, quando a consulta pediu; senão vazia. */
    public final VehicleLoad load;

    public Vehicle(String uuid, String name, String plate, Double maxWeightKg, String note,
                   long loadStartedAt, VehicleLoad load) {
        this.uuid = uuid;
        this.name = name;
        this.plate = plate;
        this.maxWeightKg = maxWeightKg;
        this.note = note;
        this.loadStartedAt = loadStartedAt;
        this.load = load == null ? new VehicleLoad(0, 0d, 0) : load;
    }

    public static Vehicle draft(String uuid, String name, String plate, Double maxWeightKg, String note) {
        return new Vehicle(uuid, name, plate, maxWeightKg, note, 0L, null);
    }

    public double overBy() {
        return VehicleLoad.overBy(maxWeightKg, load.weightKg);
    }

    /** "ABC1D23 · aguenta 8.000 kg". */
    public String summary() {
        String limite = maxWeightKg == null ? "sem limite informado"
                : "aguenta " + VehicleLoad.kg(maxWeightKg);
        return plate == null ? limite : plate + " · " + limite;
    }
}
