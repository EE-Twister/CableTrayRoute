/**
 * Three lines of help for each page in NAV_ROUTES: what to enter, what comes out, and what it means.
 *
 * scripts/generatePageShell.mjs writes a page's lines under its heading and writes all of them into
 * help.html, so no page loads this file. After a change, run `node scripts/generatePageShell.mjs`.
 * tests/pageHelp.test.mjs fails when a page has no entry.
 *
 *   enter   the inputs that matter, and where each one is found
 *   get     what the page shows or makes
 *   means   how to read the result, and what it does not cover
 *   open    false on a page that is mostly a table or a drawing: its help starts closed, so that the
 *           work stays near the top
 */
export const PAGE_HELP = Object.freeze({
  'index.html': {
    enter: 'Nothing is needed here. Open or start a project, or open any tool from the menu and use it on its own.',
    get: 'Your saved projects, the steps of the project path and what each one still needs.',
    means: 'A tick means the data for that step is there and has been checked by the page. It does not mean that an engineer has approved it.',
    open: false
  },
  'workflowdashboard.html': {
    enter: 'Nothing is needed for the figures: they come from the open project. To release a package, enter the revision, the author and the status.',
    get: 'How much of each step is done, the next step, what every study answered, a code compliance matrix and the history of released packages.',
    means: 'Work on the first blocker first, because later steps use its result. A gate that is closed says that data is missing or out of date, not that the design is wrong.',
    open: false
  },
  'scenarios.html': {
    enter: 'Pick a baseline scenario A and a scenario B from the project, or make a copy of A here and change it on the other pages.',
    get: 'Which records differ, with the old and new values, the results of both side by side, and which studies the changes affect.',
    means: 'A difference is B compared with A. Results that are marked out of date were run before the last change, so rerun that study before you choose.'
  },
  'equipmentlist.html': {
    enter: 'One row for each item: tag, description, voltage and location at least. You can also import a list from Excel or CSV.',
    get: 'The equipment register that the Load List, One-Line, arrangements and reports read, with a bar for each kind of value that is still missing.',
    means: 'The tag ties the pages together, so keep it the same everywhere. Tag and voltage come first. A full bar means that the value is entered, not that a rating has been checked.',
    open: false
  },
  'equipmentarrangements.html': {
    enter: 'The size of the room, its walls and doors, and the equipment with width, depth, height, voltage and the side it faces.',
    get: 'A plan and an elevation to scale, with the clear space in front of each item.',
    means: 'Red marks a working space or an access route that is smaller than NEC 110.26 asks for, or that something stands in. Check the voltage and the facing side first, since both set the depth.',
    open: false
  },
  'mcclineup.html': {
    enter: 'Voltage, bus ratings, available fault current and section sizes, then the buckets. The buckets can be built from the Load List.',
    get: 'The front elevation of the lineup, a simple one-line, and checks on space and on what a supplier needs to quote.',
    means: 'A section that is over its usable height needs a bucket moved. The open checks are data to settle before purchase, not faults in the lineup.',
    open: false
  },
  'loadlist.html': {
    enter: 'One row for each load: tag, source, voltage, power in kW or hp, power factor, and the demand and load factors.',
    get: 'The demand on each source, split by load type, and the full-load current of each load.',
    means: 'The longest bar is the heavy source, and its colors say what drives it. The One-Line, the Demand Schedule, Voltage Drop and the MCC and panel pages read these loads.',
    open: false
  },
  'oneline.html': {
    enter: 'Drag sources, buses, equipment and loads onto the sheet, connect them, and enter ratings and impedances in the properties of each.',
    get: 'The network that Load Flow, Short Circuit, Arc Flash and TCC all use, and the rows it can add to the schedules.',
    means: 'What is not connected or has no rating is left out of a study or stops it. Review Schedule Changes shows what would change before anything is written.',
    open: false
  },
  'datamanager.html': {
    enter: 'Filter the One-Line components, tick the ones to change, then pick a field and a value. Or send the table to Excel, edit it and import it again.',
    get: 'The common data of every component in one table, and a list of the changes to review before they are applied.',
    means: 'Changes go straight to the One-Line of the active scenario and make studies that used the old values out of date.',
    open: false
  },
  'designsynthesis.html': {
    enter: 'The supply and its limits, the design criteria, the equipment with its locations, and the corridors that cables may use.',
    get: 'A first proposal for the distribution system: sources, panels, feeders and routes, with the reason for each choice.',
    means: 'It is a starting point for an engineer to review. Protective devices and catalog items are screening candidates. Nothing reaches the schedules until you apply it.',
    open: false
  },
  'switchingprocedures.html': {
    enter: 'A title, who prepares and who reviews, then one step at a time: the kind of step, the device from the One-Line or a tag you type, and what is done to it.',
    get: 'A numbered procedure to review, print and record, and a chart of what is open, closed or grounded after each step.',
    means: 'The checks look at the order of steps and at devices that are missing. This is a planning record: it does not confirm that anything is de-energized or safe to work on.'
  },
  'demandschedule.html': {
    enter: 'The loads and their Load Type come from the Load List. Choose NEC 220 or IEC diversity, and the occupancy for lighting.',
    get: 'Connected and demand load for each category and panel, and the demand for the service entrance.',
    means: 'The demand load is the current to size the service for. A load whose type is not recognized is taken at 100 percent, so correct its Load Type if the total looks high.'
  },
  'cableschedule.html': {
    enter: 'One row for each cable: tag, from, to, conductors, size, insulation, voltage, load current and length. Raceways can be typed or come from Optimal Route.',
    get: 'The cable list that fill, voltage drop, short circuit damage checks, pull cards and cost all read, with a flag on rows that need attention.',
    means: 'The chip under each tag gives the check that is nearest its limit: the load against the ampacity, or the voltage drop. Above 100% the cable is too small. “No length” or “No load current” means that it isn’t checked.',
    open: false
  },
  'panelschedule.html': {
    enter: 'The panel’s voltage, phases, main rating and number of circuits, then the tag of a load on each breaker. Loads that the Load List feeds from the panel can be placed with one button.',
    get: 'The amperes on each phase against the main, breakers that are smaller than their load, and the circuit directory.',
    means: 'The phase with the longest bar decides. Move single-phase loads off it until the phases are even, and keep it under the main.',
    open: false
  },
  'racewayschedule.html': {
    enter: 'One row for each ductbank, tray and conduit: tag, size, and the start and end point as X, Y and Z.',
    get: 'A plan drawn from the points, with gaps and open ends marked, and the raceways that Optimal Route, Tray Fill, clash checks, supports and the hardware list use.',
    means: 'Without start and end points a raceway cannot be routed, checked for clashes or counted for hardware. Use one origin for all points.',
    open: false
  },
  'ductbankroute.html': {
    enter: 'Cover depth, concrete, soil and earth temperature, the conduits by row and column, and the cable with its current in each conduit.',
    get: 'Conduit fill, conductor temperature, and the ampacity of each cable with all of them loaded.',
    means: 'A cable passes when its current is below its ampacity in this bank. The center conduits run hottest, so move the heaviest cables outward before you increase a size.',
    open: false
  },
  'cabletrayfill.html': {
    enter: 'Inside width and load depth of the tray, the tray type, and each cable with its size, conductors, outside diameter and weight.',
    get: 'A cross-section to scale, the fill allowed by NEC 392.22 with the fill used, and the weight per foot.',
    means: 'Pass or fail comes from the NEC 392.22 rule that is named beside it. Packing density only shows how crowded the tray looks, so a tray may pass at a high density and fail at a low one.'
  },
  'conduitfill.html': {
    enter: 'Conduit type and trade size, then each cable with its outside diameter, which is on the cable’s data sheet.',
    get: 'A cross-section to scale and the fill as a percentage of the inside area.',
    means: 'NEC Chapter 9 allows 53 percent for one cable, 31 for two and 40 for three or more. Also look at the jam ratio when three cables of one size are pulled together.'
  },
  'conduitbend.html': {
    enter: 'For each run: trade size and the bends in order, with their heights and angles. Coordinates are only needed for the 3D view.',
    get: 'Mark spacing and shrink for each bend, the total degrees of the run and the smallest pull box.',
    means: 'More than 360 degrees between pull points is not allowed (NEC 358.26), so add a pull point. The marks are for bending in the field: check them against the bender’s own chart.'
  },
  'supportspan.html': {
    enter: 'The NEMA load class of the tray and the weight of the cables per foot, or the list of cables.',
    get: 'The longest support spacing that the tray can take at this load.',
    means: 'The span is never more than the rated span of the class, even when the tray is lightly loaded. Wind, snow and a person’s weight are not in it.'
  },
  'seismicBracing.html': {
    enter: 'SDS and SD1 for the site, the risk category, the importance factor, the tray height, the roof height and the weight per foot.',
    get: 'The seismic design category, the force per foot in each direction and the largest brace spacing.',
    means: 'Multiply the force per foot by the brace spacing to get the load on one brace, then choose the brace and its anchor for that load. The method is ASCE 7-16.'
  },
  'cableFaultBracing.html': {
    enter: 'Symmetrical fault current and X/R from Short Circuit, the cable arrangement and spacing, and the distance between cleats.',
    get: 'Peak current, the force between the cables and the cleat strength that is needed with its safety factor.',
    means: 'The cleat’s rated strength must be at least the strength shown. If it is not, put the cleats closer together or choose a stronger one: the force grows with the square of the current.'
  },
  'trayhardwarebom.html': {
    enter: 'Trays with start and end points in the Raceway Schedule, the load class, the cable weight and the length of a straight section.',
    get: 'Straight sections, fittings, splice plates and supports with quantities, ready to export.',
    means: 'Quantities come from the geometry alone, so add your own allowance for waste and field changes. Trays without coordinates are left out.'
  },
  'clashdetect.html': {
    enter: 'Trays with start and end points, width and depth in the Raceway Schedule, and the smallest clearance that you accept.',
    get: 'Each pair of trays that touch or come too close, with the place and the distance.',
    means: 'A hard clash is two trays in the same space. A clearance warning is a pair closer than your limit. Only trays are compared, not steel, pipe or ducts.'
  },
  'designrulechecker.html': {
    enter: 'Nothing new: it reads the Cable Schedule, the Raceway Schedule and the routes. Set the fill limit and the checks to skip.',
    get: 'A list of findings with the rule, the item and what to change.',
    means: 'Red must be resolved, amber needs a decision and grey was not checked because data is missing. A short list with many grey lines is not a pass.'
  },
  'designcoach.html': {
    enter: 'Nothing new: it reads the results of the studies you have run. Run the main studies first.',
    get: 'Recommendations across all studies, the most serious first, each with a link to the page where it is fixed.',
    means: 'Look first at which studies it is based on: one that is left out or not run gives no advice. A finding that you accept or dismiss comes back when it gets worse.'
  },
  'spoolsheets.html': {
    enter: 'Trays with coordinates in the Raceway Schedule, or one run typed here. Then the section length, the support spacing, the size of a group and the shipping and handling limits.',
    get: 'Spools of tray to build in the shop, each with its cuts, hardware, weight and cables.',
    means: 'A spool that is over the shipping length or the handling weight has to be split, and the page can split long runs for you. The groups come from position only, so check access and field welds yourself.'
  },
  'windload.html': {
    enter: 'Basic wind speed from the ASCE 7 Hazard Tool, the exposure category, the height, the tray width, its covers and the support span.',
    get: 'Design wind pressure and the side force per foot and on each support.',
    means: 'The side force is what the support and its bracing must resist. Speed counts most, because the force grows with its square. Tray height, covers and a longer span raise it too.'
  },
  'structuralcombinations.html': {
    enter: 'Tray and cable weight, wind and seismic data for the site, the geometry, and the capacity of the support if you know it.',
    get: 'Vertical and lateral load for each ASCE 7 combination, LRFD or ASD, with the one that governs marked.',
    means: 'Compare LRFD results with a design strength and ASD results with an allowable load. Different combinations can govern vertically and sideways.'
  },
  'optimalRoute.html': {
    enter: 'Trays, conduits and ductbanks with coordinates, and cables with a start and an end point. All of them can come from the project.',
    get: 'The path of each cable, its length, the raceways it uses and how full they become, in a table and in 3D.',
    means: 'Failed means that no raceway with room and the right cable group reaches the end. A field length is the part outside any raceway: add a raceway if it is long.',
    open: false
  },
  'pullcards.html': {
    enter: 'Routes from Optimal Route, loaded from the project or imported. Add the cable maker’s limits for tension and sidewall pressure.',
    get: 'Cables grouped into pulls, with length, weight, estimated tension, the better pulling direction and a card for the crew.',
    means: 'There is no pass or fail until the maker’s limits are entered. If the tension is over the limit, pull from the other end or add a pull point.'
  },
  'procurementschedule.html': {
    enter: 'Where the lengths come from: the routes, the Cable Schedule, or cuts typed here. Then the trim allowance and the reel sizes that your supplier offers.',
    get: 'Length to order for each cable specification, the reels, the cuts on each reel and what is left over.',
    means: 'A lot left over means that another reel size may cost less. A cable without a length is not in the order. Lengths from the schedule are an estimate.'
  },
  'costestimate.html': {
    enter: 'Labor rates, prices, contingency and the dates and indexes used for escalation. Quantities come from the schedules and the routes.',
    get: 'Material and labor cost by group, the contingency and the total, with what each quantity is based on.',
    means: 'The class at the top says how exact the estimate is. The built-in prices are only a start: import your own before you share the total.'
  },
  'submittal.html': {
    enter: 'Project name, number, client, engineer, date and code edition, and the sections to include.',
    get: 'A package of schedules, study answers and tray fill with a cover, a compliance statement and a signature block, to print or export. Above it, a list of what is blank or fails.',
    means: 'Send it when the list above it is clear. Study results that are out of date are withheld, and a subject nobody checked says so.'
  },
  'projectreport.html': {
    enter: 'Cover data, the revision table and the sections you want. A preset ticks the usual ones.',
    get: 'One calculation book with schedules and study results, as PDF, Excel, HTML or JSON.',
    means: 'A section marked out of date holds a result from before the last change: rerun that study and generate the preview again.'
  },
  'productconfig.html': {
    enter: 'Cable weight, support span, cable area, the environment and the kind of cable.',
    get: 'A tray type, NEMA load class, width, depth, material and finish, with the reason for each.',
    means: 'It is a specification to start from. Confirm it against a maker’s catalog, since classes and sizes in stock differ.'
  },
  'intlCableSize.html': {
    enter: 'The standard, how the cable is installed, conductor, insulation, design current, ambient temperature and number of grouped circuits.',
    get: 'The smallest size that carries the current, or a check of the size you give.',
    means: 'The ampacity after the temperature and grouping factors must be at least the design current. Voltage drop, fault rating and the protective device are separate checks.'
  },
  'iec60287.html': {
    enter: 'Conductor size, insulation, sheath and armor, how it is installed, burial depth, soil resistivity and ambient temperature.',
    get: 'The steady current that brings the conductor to its limit, with the losses and each thermal resistance.',
    means: 'The load current must stay below the rating. In the ground, soil resistivity changes the answer most, so use a measured or a dry-season value.'
  },
  'cablethermalenv.html': {
    enter: 'One cable, the air and soil conditions, and the installations to compare: tray, conduit, duct bank or direct burial.',
    get: 'Ampacity for each installation, with the steps that reduce it, and the conductor temperature through a day.',
    means: 'The largest step down is the limiting factor to work on. A negative margin means that the design current is more than that installation can carry.'
  },
  'directburial.html': {
    enter: 'Current per circuit, soil resistivity and temperature, cover, and the conductor sizes and spacings to try.',
    get: 'How many circuits fit side by side for each size and spacing, with trench width and cost per foot.',
    means: 'The marked row is the lowest installed cost that carries the current in the hottest position. A higher soil resistivity reduces the number of circuits quickly.'
  },
  'tcc.html': {
    enter: 'Pick devices from the One-Line or the library, set their trips, and pick the cable or transformer to protect.',
    get: 'Their time-current curves on one chart, with the margin between each pair.',
    means: 'The curve nearest the load must lie below and to the left of the next one up to the available fault current. Where bands touch, both devices may open.',
    open: false
  },
  'harmonics.html': {
    enter: 'Loads with a harmonic spectrum on the One-Line, and the maximum demand current at the point of common coupling.',
    get: 'Voltage and current distortion for each bus and branch, with the IEEE 519 limit beside it.',
    means: 'IEEE 519 limits apply at the point of common coupling, not at each machine. If a bus is over its limit, look at the dominant order and at its local sources first.'
  },
  'capacitorbank.html': {
    enter: 'Real power, present and target power factor, voltage, and the short-circuit MVA at the bus. Tick the harmonic orders that are present.',
    get: 'The kvar needed, a standard bank size and the order at which the bank resonates with the source.',
    means: 'Danger means that resonance is within 0.5 of an order that is present: use a detuned reactor. Too large a bank gives a leading power factor at light load.'
  },
  'frequencyscan.html': {
    enter: 'Source strength and X/R at the bus, and each capacitor bank, filter and series cable.',
    get: 'Impedance against harmonic order from the 1st to the 50th, with the resonant peaks marked.',
    means: 'A peak within 0.5 of an order that your drives make will raise the voltage distortion. Move it with a detuning reactor or a different bank size.'
  },
  'voltageflicker.html': {
    enter: 'Short-circuit strength at the point of common coupling, and each load step with its size and how often it repeats.',
    get: 'Short-term flicker (Pst) for the steps together, and long-term flicker (Plt) when you enter a measured series.',
    means: 'Up to 0.8 is comfortable, up to 1.0 is marginal, and above 1.0 people will see the light flicker. Fewer or softer starts lower it.'
  },
  'busdust.html': {
    enter: 'Load current, run length, conductor, voltage, orientation, ambient temperature, stacked runs, fault current and support span.',
    get: 'The standard busway rating to order, the voltage drop and the longest support span at the fault current.',
    means: 'The rating after all reductions must be at least the load current. The span check protects the bars from the fault forces: put supports closer if it fails.'
  },
  'sustainability.html': {
    enter: 'The grid region or your own factor, the project life and the conductor losses. Materials come from the schedules.',
    get: 'Carbon from materials and carbon from losses over the project life, by category.',
    means: 'Losses usually outweigh materials over a long life, which can justify a larger conductor. Items with no factor are skipped and listed, so the total is a lower limit.'
  },
  'battery.html': {
    enter: 'Average and peak load, runtime, chemistry, temperature and margins. For a real cell selection, add the duty cycle and the maker’s discharge table.',
    get: 'Bank size in kWh, UPS size in kVA, runtime at other loads and a rack layout.',
    means: 'The quick method is for budget and floor space. Order from the duty cycle method with the maker’s data, and remember that the bank must still do its job at the end of its life.'
  },
  'generatorsizing.html': {
    enter: 'Loads with demand factors, altitude, ambient temperature, the largest motor and how it starts, and the fuel tank.',
    get: 'The smallest standard set after site derating, the voltage dip when the motor starts and the runtime.',
    means: 'Either the running load or the motor start can set the size. If the dip is over your limit, use a softer start or a larger alternator.'
  },
  'ibr.html': {
    enter: 'PV array or battery ratings with irradiance, temperature or state of charge, and the inverter’s rating and current limit.',
    get: 'AC output, charge or discharge power, fault current from the inverter and its reactive power at a given voltage.',
    means: 'An inverter gives only about its rated current into a fault, so overcurrent devices may not see it. Each part of the page can be run on its own.'
  },
  'derinterconnect.html': {
    enter: 'Rating of the resource, strength and voltage at the connection point, existing fault duty, trip settings and harmonic currents.',
    get: 'A result for each of the six IEEE 1547 screens, with the limit and the calculated value.',
    means: 'One failed screen usually leads the utility to ask for a detailed study. A pass here does not replace the utility’s own review.'
  },
  'motorStart.html': {
    enter: 'The largest voltage sag and acceleration time you accept, then for each motor its size, locked-rotor current, inertia, load torque and starter.',
    get: 'Inrush current, the lowest voltage while it starts, and the time to reach speed.',
    means: 'Too deep a sag can drop out contactors and dim lights. Too long a start can trip or overheat the motor. A softer starter lowers the sag but also the torque.'
  },
  'loadFlow.html': {
    enter: 'A connected One-Line with a source, loads and impedances. Here you set only the base MVA and whether the system is balanced.',
    get: 'Voltage at each bus, and power, current and voltage drop in each branch, also shown on the One-Line.',
    means: 'Look for buses below 0.95 or above 1.05 per unit and for branches above their rating. A bus shown as de-energized has no closed path to a source.'
  },
  'quasidynamic.html': {
    enter: 'The One-Line as the base case, and a load profile: a built-in one or your own as CSV.',
    get: 'The highest and lowest voltage at each bus through the period, the peak and the lightest hour, and the energy lost.',
    means: 'Low voltage shows at the peak and high voltage at the lightest load, often with solar. All loads move together, so one unusual feeder is not seen.'
  },
  'optimalpowerflow.html': {
    enter: 'Smallest and largest output and the three cost coefficients of each generator, then the demand and the losses.',
    get: 'The output of each unit at the lowest total fuel cost, and the cost of one more MW.',
    means: 'A unit at its maximum has no reserve left. Only cost and limits are considered, not line ratings, voltage or start-up.'
  },
  'probabilisticloadflow.html': {
    enter: 'The One-Line as the base case, how load and generation vary, and the number of scenarios.',
    get: 'The chance that a bus leaves 0.95 to 1.05 per unit, with the spread of voltages and losses.',
    means: 'Read it as risk: 5 percent is about one hour in twenty at the conditions you described. Run more scenarios if the answer moves when you change the seed.'
  },
  'sagtension.html': {
    enter: 'The conductor, the spans in the section, the NESC loading district and the design tension as a percentage of strength.',
    get: 'Sag and tension under ice, wind and heat, and a stringing table for the crew.',
    means: 'Use the largest sag to check clearance to ground and the largest tension for the structures. The crew uses the row for the temperature on the day.'
  },
  'substationlayout.html': {
    enter: 'The equipment and its voltage, from the One-Line or typed in.',
    get: 'A first plan with working clearances, the fence and the outline of the ground grid.',
    means: 'Use it for land area and to start the Ground Grid study. It has no phase spacing, road access or oil containment, so it is not a general arrangement.'
  },
  'voltagestability.html': {
    enter: 'Buses with load, generation and shunts, branches with impedance, and how far to raise the load.',
    get: 'Bus voltage against load up to the last point that solves, and voltage against reactive power at one bus.',
    means: 'The distance between today’s load and the last solved point is the margin. A steep curve near today’s load means that a little more load can pull the voltage down fast.'
  },
  'shortCircuit.html': {
    enter: 'A One-Line with source fault MVA, transformer impedance, cable lengths and motors. Here you choose the scope and the method.',
    get: 'Three-phase, line-to-ground and line-to-line fault current at each bus.',
    means: 'Each device must have an interrupting rating above the current at its bus. Rows marked with weak input quality use assumed values, so settle those before you rely on them.'
  },
  'iec60909.html': {
    enter: 'The One-Line as the network, maximum or minimum fault, voltage tolerance, fault duration and frequency.',
    get: 'Initial, peak, breaking and thermal equivalent current for each bus.',
    means: 'Use the maximum fault for breaking and peak ratings, and the minimum fault to check that protection operates. The edition used is IEC 60909-0:2016.'
  },
  'arcFlash.html': {
    enter: 'Short Circuit results and protective devices with settings, and for each location the gap, the enclosure and the working distance.',
    get: 'Incident energy, the arc flash boundary, the arc rating needed and a draft label for each location.',
    means: 'The clearing time drives the energy, so check where it came from. A label is a draft until its data is complete and an engineer has approved it.'
  },
  'dcshortcircuit.html': {
    enter: 'Battery cells and internal resistance, cable and bus resistance, inductance, the protective devices and the arc data.',
    get: 'The DC fault current and how fast it rises, the arc flash energy and a check of each device.',
    means: 'The device needs a DC interrupting rating above the fault current at this voltage. A rating for AC does not count.'
  },
  'differentialprotection.html': {
    enter: 'The kind of zone, both CT ratios, voltages, tap, slopes and pickup from the relay setting sheet, and the currents to test.',
    get: 'The relay’s operating curve with your test point on it, and whether the relay would trip.',
    means: 'A point above the curve trips. Test an outside fault, which must stay below, as well as an inside one, which must be above.'
  },
  'equipmentevaluation.html': {
    enter: 'Interrupting and withstand ratings on the One-Line, and a current Short Circuit result.',
    get: 'Rating, fault current and margin for each device, with pass, fail or incomplete.',
    means: 'A negative margin is equipment that is not rated for its place. Incomplete means that a rating or a result is missing, so it is not a pass.'
  },
  'bessHazard.html': {
    enter: 'Capacity, chemistry and arrangement of the batteries, the room, the vent, and the distance to each exposure.',
    get: 'Distances that need review, an estimate of how a cell failure spreads and a first vent area.',
    means: 'These are triggers for review and not code clearances. The UL 9540A test report and the adopted fire code decide.'
  },
  'hazareaclassification.html': {
    enter: 'The classified areas with class, zone or division, group and T-class, and the equipment with its protection type and T-rating.',
    get: 'A plan of the areas and a check of each item against the area it stands in.',
    means: 'Fail means that the item may not be installed there. Incomplete or a warning means that data is missing, so ask for the certificate.'
  },
  'insulationcoordination.html': {
    enter: 'System voltage, altitude, earthing, the arrester’s residual voltages and the expected overvoltages.',
    get: 'The standard insulation level (BIL, and SIL where it applies) and the protective margin of the arrester.',
    means: 'The lightning margin should be 20 percent or more. If it is lower, choose an arrester with a lower residual voltage or move it closer to the equipment.'
  },
  'lighting.html': {
    enter: 'Room size, mounting height, reflectances, number of luminaires, lumens and the light loss factor. Add an IES file for a point check.',
    get: 'Average maintained light on the floor and, with an IES file, the lowest point.',
    means: 'NFPA 101 asks for an average of 1 fc and at least 0.1 fc at any point when the lights start on battery. Without an IES file the lowest point is not checked.'
  },
  'groundgrid.html': {
    enter: 'Soil resistivity from a Wenner test, the size of the grid, its conductors and rods, the grid current, the clearing time and the surface rock.',
    get: 'Grid resistance, ground potential rise, and touch and step voltages with their tolerable limits.',
    means: 'Touch and step voltage must both be below the limit. If touch voltage fails, put conductors closer together or add rods at the edge. Crushed rock raises the limit.'
  },
  'lightningprotection.html': {
    enter: 'Flash density for the site, the size and use of the structure, and the air terminals or mast. The surge arrester is optional.',
    get: 'Expected strikes per year against what is tolerable, the protection level and what the terminals cover.',
    means: 'More strikes than tolerable means that protection is needed. An area outside the coverage can be hit, so move or add terminals there.'
  },
  'cathodicprotection.html': {
    enter: 'Soil resistivity and pH, the pipe or tank surface, the coating, the design life and the kind of anodes.',
    get: 'The current that is needed, the number and mass of anodes or the rectifier rating, and a layout.',
    means: 'This is a preliminary size. Whether the structure is protected is shown only by potentials measured in the field, which you can add as evidence.'
  },
  'dissimilarmetals.html': {
    enter: 'The two metals, the environment, how often the joint is wet, both exposed areas and how well they are isolated.',
    get: 'The driving voltage between the metals, a relative risk and what lowers it.',
    means: 'A small anode beside a large cathode is the worst case. The risk ranks one joint against another and does not predict a corrosion rate.'
  },
  'autosize.html': {
    enter: 'Load current or kW, voltage, temperatures and conductors in the raceway. Or motor hp, or transformer kVA.',
    get: 'Conductor size, breaker or fuse rating and, for a transformer, its standard size, with the NEC rule for each.',
    means: 'These are the smallest sizes that meet the rules listed. Voltage drop and fault rating are not in them, so check long runs in Voltage Drop.'
  },
  'heattracesizing.html': {
    enter: 'Pipe size, insulation, lowest ambient temperature, wind, the temperature to maintain, supply voltage and circuit length.',
    get: 'Heat loss per foot, the cable rating needed, the circuit load and a bill of materials.',
    means: 'The cable’s output at the maintain temperature must be at least the heat loss with margin. If the circuit is too long for its breaker, split it.'
  },
  'reliability.html': {
    enter: 'Time between failures and time to repair for each One-Line component. Defaults are filled in and can be replaced.',
    get: 'Availability for each load, the single and double failures that cut it off, and the outage hours in a year.',
    means: 'A single failure at the top of the list is where redundancy helps most. The figures are only as good as the failure data, so record its source.'
  },
  'emf.html': {
    enter: 'Phase current, number of cable sets, tray width, cable diameter and the distance from the tray.',
    get: 'The magnetic field at that distance and a curve out to 120 inches.',
    means: 'The ICNIRP 2010 reference levels are 200 µT for the public and 1000 µT at work. A trefoil arrangement or more distance lowers the field.'
  },
  'transientstability.html': {
    enter: 'Inertia, mechanical power, the largest power transfer before, during and after the fault, and the clearing time.',
    get: 'Rotor angle against time, and the longest clearing time that stays stable.',
    means: 'The generator stays in step when the first swing turns back. Keep the real clearing time, with breaker time, well below the critical one. The model is one machine on a strong grid.'
  },
  'contingency.html': {
    enter: 'The One-Line as the network, the voltage range you accept and the loading that counts as an overload.',
    get: 'One load flow for each branch taken out, with the voltages and overloads that follow.',
    means: 'A violation shows what the system cannot lose. A case that does not converge is reported as such and needs a closer look: it is not a pass.'
  },
  'voltagedropstudy.html': {
    enter: 'Cables with size, length and voltage. The current comes from the Cable Schedule, from Load Flow or from the Load List.',
    get: 'The drop in each cable and along each path from the source, with a larger size where one helps.',
    means: 'The NEC recommends no more than 3 percent for a feeder or a branch and 5 percent together. Warn starts at 80 percent of that. Not evaluated means that data is missing.'
  },
  'custom-components.html': {
    enter: 'A name, the kind of component, its symbol, where it connects and its default properties.',
    get: 'A new item in the One-Line palette.',
    means: 'It is saved in this browser. Studies treat it as the type you choose, so choose the type that behaves like it.'
  },
  'library.html': {
    enter: 'The components, categories and icons of the One-Line palette. Search the protective devices by maker or type.',
    get: 'Defaults for new components, and a list of the curves on file with how well each is supported.',
    means: 'Source verified means that a curve was compared with published data. An engineer still confirms it before settings are issued.',
    open: false
  },
  'trustcenter.html': {
    enter: 'Nothing. Run the benchmarks.',
    get: 'Known problems solved by the app’s calculations, each with the expected and the calculated value.',
    means: 'A pass shows that the arithmetic is right for that case. It does not check your inputs or prove that a design meets a code.'
  },
  'cybercompliance.html': {
    enter: 'Each networked device with its class, zone, firmware, protocols, remote access and the evidence you hold.',
    get: 'A matrix of NERC CIP and IEC 62443 controls with what is missing for each device.',
    means: 'It finds gaps in evidence. The asset owner decides which rules apply and accepts the evidence.'
  },
  'fieldview.html': {
    enter: 'Scan the QR code on a pull card or a label, or type part of a tag to find the cable or tray. The project has to be open in this browser.',
    get: 'The data of that one item, sized for a phone, with room to record what you find.',
    means: 'It shows the project as it is in this browser. Compare it with what is installed and record any difference.',
    open: false
  },
  'samplegallery.html': {
    enter: 'Nothing. Choose a sample project.',
    get: 'A complete project opened in the workspace, with a checklist of pages to visit.',
    means: 'The values show how the tools work together and are not a design to copy. Save your own project first, because the sample takes its place.'
  },
  'validation.html': {
    enter: 'Nothing. Use the headings to find a study.',
    get: 'The standard and edition behind each study, its test cases and its limits.',
    means: 'Cite the edition listed here with a result. If your project has adopted another edition, check the difference by hand.'
  },
  'help.html': {
    enter: 'Nothing. Find a tool by name, or press Site Help on any page.',
    get: 'The project steps, keyboard shortcuts and three lines on every page.',
    means: 'Each page works on its own. A project only saves you typing the same data again.',
    open: false
  },
  'account.html': {
    enter: 'Your name and email, or your present and new password.',
    get: 'An updated profile and a list of the devices where you are signed in.',
    means: 'If you see a device you do not know, sign out all sessions and change the password.',
    open: false
  },
  'admin.html': {
    enter: 'Sign in with an administrator account. Then filter the audit log or change the role of a user.',
    get: 'Users and their roles, requests to delete an account and the audit log.',
    means: 'A role decides what a user may change. Every change made here is written to the log.',
    open: false
  }
});

/** The three lines in the order and with the headings used everywhere. */
export const PAGE_HELP_LINES = Object.freeze([
  ['enter', 'What to enter'],
  ['get', 'What you get'],
  ['means', 'What it means']
]);
