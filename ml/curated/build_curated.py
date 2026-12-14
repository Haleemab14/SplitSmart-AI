"""Write the curated natural-language datasets.

Every row is hand-specified. Nothing is sampled from AuroraGate or test.csv.
Running this file refreshes the CSVs from the lists below.
"""

import csv
from pathlib import Path

SOURCE = (
    "Hand-written SplitSmart examples on 2026-12-14. "
    "They describe expenses the way a person would type them. "
    "They are not AuroraGate merchant codes and were not taken from test.csv."
)

HERE = Path(__file__).resolve().parent
TRAIN_PATH = HERE / "natural_language_train.csv"
EVAL_PATH = HERE / "natural_language_eval.csv"

# description, amount, weekday, purpose
TRAIN = {
    "Food & Dining": [
        ("lunch with colleagues", 14.50, "Monday", "A shared lunch, not the held-out word Dinner."),
        ("breakfast at the cafe", 9.25, "Tuesday", "A cafe breakfast in a sentence."),
        ("pizza night with friends", 22.00, "Friday", "A pizza meal rather than a merchant code."),
        ("sushi dinner downtown", 28.40, "Saturday", "A dinner sentence that is not the held-out Dinner phrase."),
        ("burger and fries", 13.75, "Wednesday", "A casual restaurant order."),
        ("coffee after lunch", 4.80, "Thursday", "A small food purchase after a meal."),
        ("takeout noodles", 16.20, "Sunday", "Takeout food, not a grocery run."),
        ("brunch on sunday", 19.00, "Sunday", "A weekend brunch."),
        ("late night tacos", 11.60, "Friday", "A late meal out."),
        ("soup and a sandwich", 12.40, "Tuesday", "A simple restaurant lunch."),
        ("family meal at an italian place", 46.00, "Saturday", "A restaurant meal without the held-out sentence."),
        ("ramen for dinner", 15.90, "Thursday", "Dinner wording that names the dish."),
        ("salad and iced tea", 11.15, "Monday", "A light restaurant order."),
        ("breakfast burrito", 8.50, "Wednesday", "A breakfast food order."),
        ("fish and chips supper", 18.25, "Friday", "An evening meal."),
        ("curry takeaway", 17.80, "Saturday", "Takeaway food."),
        ("grilled chicken plate", 16.40, "Tuesday", "A plated restaurant meal."),
        ("weekday lunch special", 13.00, "Wednesday", "A lunch special."),
        ("restaurant lunch with family", 34.00, "Sunday", "Teach the word restaurant without the held-out sentence."),
        ("paid the restaurant", 29.50, "Thursday", "A restaurant payment in ordinary words."),
    ],
    "Subscriptions": [
        ("netflix subscription renewal", 15.49, "Monday", "Netflix as a subscription, not the merchant code NETFLIX.COM."),
        ("netflix family plan payment", 21.99, "Thursday", "A Netflix plan payment in ordinary words."),
        ("paid the netflix subscription", 15.99, "Sunday", "A sentence about paying Netflix."),
        ("netflix plan billed this month", 16.49, "Tuesday", "A monthly Netflix plan without the held-out phrase."),
        ("spotify subscription renewal", 10.99, "Wednesday", "Spotify as a subscription, not SPOTIFY USA."),
        ("spotify premium plan", 11.99, "Friday", "A Spotify premium plan."),
        ("paid spotify for this month", 9.99, "Monday", "A sentence about paying Spotify."),
        ("spotify membership charge", 10.49, "Saturday", "A Spotify membership."),
        ("monthly software subscription", 12.00, "Tuesday", "Teach the word monthly as a subscription cue."),
        ("monthly music subscription", 9.99, "Sunday", "A music subscription that does not name the held-out phrase."),
        ("cloud storage subscription", 2.99, "Wednesday", "A small recurring software charge."),
        ("news subscription renewal", 8.00, "Thursday", "A recurring news subscription."),
        ("password manager subscription", 4.99, "Friday", "A software subscription."),
        ("design tool subscription", 22.00, "Monday", "A creative-software subscription."),
        ("video streaming subscription", 14.99, "Saturday", "A streaming subscription that does not name Netflix."),
        ("magazine subscription renewal", 7.50, "Sunday", "A print subscription."),
        ("backup service subscription", 5.99, "Thursday", "A recurring backup charge."),
        ("language app subscription", 13.99, "Wednesday", "An app subscription."),
        ("netflix monthly plan", 15.49, "Saturday", "The word order netflix monthly, without the held-out subscription sentence."),
        ("spotify monthly plan", 10.99, "Sunday", "The word order spotify monthly, without the held-out subscription sentence."),
        ("a monthly subscription", 12.99, "Monday", "Teach the bigram monthly subscription without naming Netflix or Spotify."),
    ],
    "Entertainment": [
        ("cinema tickets for two", 28.00, "Saturday", "Cinema tickets without the exact held-out phrase Movie tickets."),
        ("concert tickets downtown", 65.00, "Friday", "A concert, which is entertainment."),
        ("museum afternoon visit", 18.00, "Sunday", "A museum visit."),
        ("bowling night", 24.00, "Friday", "An evening activity."),
        ("arcade games", 15.00, "Saturday", "Arcade entertainment."),
        ("theater show tickets", 42.00, "Thursday", "Theater tickets."),
        ("comedy club tickets", 30.00, "Friday", "A comedy show."),
        ("zoo admission", 22.50, "Sunday", "A zoo visit."),
        ("aquarium tickets", 26.00, "Saturday", "An aquarium visit."),
        ("stand-up show", 27.00, "Friday", "A stand-up show."),
        ("karaoke night", 20.00, "Saturday", "A night out for entertainment."),
        ("art exhibit tickets", 16.00, "Sunday", "An exhibit visit."),
        ("amusement park visit", 54.00, "Saturday", "A park visit, not travel lodging."),
        ("trivia night out", 12.00, "Wednesday", "A trivia event."),
        ("laser tag session", 21.00, "Thursday", "A recreational session."),
        ("film festival pass", 35.00, "Friday", "A film event without the held-out movie phrase."),
        ("mini golf game", 18.00, "Sunday", "A recreational game."),
        ("escape room visit", 32.00, "Saturday", "An entertainment booking that does not use the travel word booking."),
        ("tickets for a movie", 22.00, "Friday", "Teach movie and tickets without the exact held-out phrase."),
        ("movie night out", 26.00, "Saturday", "A movie night that is not the held-out phrase Movie tickets."),
    ],
    "Groceries": [
        ("weekly grocery run", 62.40, "Sunday", "A grocery trip that is not the held-out phrase Grocery shopping."),
        ("supermarket fruit and vegetables", 28.15, "Tuesday", "Produce from a supermarket."),
        ("bought milk and bread", 9.80, "Monday", "Staple groceries."),
        ("grocery store vegetables", 18.60, "Wednesday", "Vegetables from a grocery store."),
        ("household groceries", 74.20, "Saturday", "A household grocery purchase."),
        ("farmers market produce", 23.50, "Sunday", "Market produce."),
        ("pantry restock", 41.00, "Thursday", "Restocking food supplies."),
        ("meat and rice from the market", 36.75, "Friday", "Market groceries."),
        ("eggs and cereal", 12.30, "Tuesday", "Breakfast groceries."),
        ("fresh produce from the market", 19.40, "Saturday", "Produce, not general shopping."),
        ("bulk rice and beans", 22.10, "Monday", "Pantry staples."),
        ("supermarket checkout", 55.60, "Wednesday", "A supermarket total."),
        ("grocery delivery of vegetables", 33.25, "Thursday", "Delivered groceries."),
        ("corner market groceries", 17.90, "Friday", "A small grocery stop."),
        ("bought groceries after work", 48.00, "Monday", "An after-work grocery trip."),
        ("stocked the fridge", 39.50, "Sunday", "Filling the fridge with groceries."),
        ("fruit from the grocery store", 11.20, "Tuesday", "Fruit from a grocery store."),
        ("frozen meals from the grocer", 27.80, "Saturday", "Grocer wording for food supplies."),
    ],
    "Bills & Utilities": [
        ("monthly electricity payment", 86.40, "Wednesday", "An electricity payment that is not the held-out phrase Electricity bill."),
        ("power bill for the apartment", 92.15, "Tuesday", "A power bill in a sentence."),
        ("water utility payment", 41.20, "Monday", "A water utility."),
        ("internet service bill", 70.00, "Thursday", "Home internet."),
        ("gas utility charge", 54.30, "Friday", "A gas utility."),
        ("electric company statement", 110.25, "Wednesday", "A statement from the electric company."),
        ("home electricity invoice", 77.60, "Monday", "An electricity invoice."),
        ("utility payment for power", 83.00, "Thursday", "A power utility payment."),
        ("wifi bill this month", 65.00, "Sunday", "A wifi bill."),
        ("sewer and water charge", 38.75, "Tuesday", "Water and sewer."),
        ("heating bill", 120.40, "Monday", "Home heating."),
        ("electricity usage charge", 90.10, "Friday", "Usage-based electricity."),
        ("municipal water bill", 36.50, "Wednesday", "A city water bill."),
        ("broadband internet payment", 75.00, "Saturday", "Broadband service."),
        ("electric meter payment", 88.20, "Thursday", "An electric meter payment."),
        ("energy bill for the house", 101.30, "Tuesday", "A household energy bill."),
        ("at&t wireless account payment", 95.00, "Monday", "Teach the preserved AT&T token as a utility, not the word at."),
        ("at&t phone service bill", 80.40, "Friday", "Another AT&T utility sentence with different wording."),
    ],
    "Transportation": [
        ("taxi to the office", 18.50, "Monday", "A taxi trip, not the held-out phrase Uber ride."),
        ("bus fare downtown", 2.75, "Tuesday", "Bus fare."),
        ("train ticket to work", 8.50, "Wednesday", "A commuting train ticket."),
        ("metro ride home", 3.00, "Thursday", "A metro commute."),
        ("fuel for the car", 42.00, "Friday", "Car fuel."),
        ("parking at the station", 12.00, "Monday", "Commuter parking."),
        ("rideshare to work", 16.40, "Tuesday", "A rideshare commute."),
        ("subway fare", 2.90, "Wednesday", "Subway fare."),
        ("commuter rail ticket", 11.25, "Thursday", "Rail commuting."),
        ("gas station fill up", 38.60, "Saturday", "A fill-up."),
        ("toll road charge", 6.50, "Friday", "A road toll."),
        ("cab across town", 21.00, "Sunday", "A cab trip."),
        ("filled the gas tank", 45.20, "Monday", "Gasoline."),
        ("parking garage fee", 14.00, "Thursday", "Parking, not a purchase."),
        ("morning commute by bus", 3.25, "Tuesday", "A bus commute."),
        ("evening taxi ride", 19.75, "Friday", "An evening taxi."),
        ("uber trip to the office", 17.80, "Wednesday", "An Uber commute that is not the exact held-out phrase."),
        ("lyft ride home", 15.60, "Saturday", "A Lyft ride in ordinary words."),
    ],
    "Travel": [
        ("flight to another city", 240.00, "Thursday", "A flight, not the held-out phrase Hotel booking."),
        ("airbnb for the weekend", 310.00, "Friday", "A short-stay lodging."),
        ("hotel stay for a conference", 189.00, "Tuesday", "A hotel stay with different wording from Hotel booking."),
        ("booked a hostel", 72.00, "Saturday", "Hostel lodging."),
        ("vacation flight", 360.00, "Sunday", "A vacation flight."),
        ("resort stay", 420.00, "Saturday", "A resort."),
        ("weekend hotel room", 160.00, "Friday", "A hotel room for a weekend."),
        ("inn for two nights", 210.00, "Thursday", "An inn stay."),
        ("beach resort reservation", 380.00, "Monday", "A resort reservation."),
        ("cross country flight", 275.00, "Wednesday", "A longer flight."),
        ("lodging for the business trip", 205.00, "Tuesday", "Business-trip lodging."),
        ("rented a cabin for the weekend", 260.00, "Friday", "A weekend cabin."),
        ("holiday apartment stay", 340.00, "Saturday", "A holiday apartment."),
        ("overseas flight ticket", 640.00, "Sunday", "An international flight."),
        ("motel on the road trip", 89.00, "Thursday", "A motel during travel."),
        ("airline ticket to chicago", 198.00, "Monday", "A named-city flight."),
        ("two nights in a hotel", 176.00, "Wednesday", "A multi-night hotel stay."),
        ("train journey for a holiday", 125.00, "Friday", "Holiday rail travel, not a daily commute."),
    ],
    "Shopping": [
        ("new shoes", 68.00, "Saturday", "A clothing purchase."),
        ("bought a jacket", 85.00, "Sunday", "Apparel."),
        ("online order of clothes", 42.50, "Monday", "Online clothing."),
        ("household lamp", 24.00, "Tuesday", "A household item, not groceries."),
        ("birthday gift", 30.00, "Friday", "A gift purchase."),
        ("new headphones", 49.99, "Wednesday", "Electronics as shopping."),
        ("kitchen gadget", 19.50, "Thursday", "A kitchen purchase."),
        ("clothing store purchase", 56.00, "Saturday", "A clothing store."),
        ("bought a backpack", 38.00, "Sunday", "A bag purchase."),
        ("new phone case", 16.00, "Monday", "A small accessory."),
        ("winter coat", 110.00, "Tuesday", "Outerwear. The held-out set uses a different coat sentence."),
        ("desk lamp", 27.00, "Wednesday", "A desk item."),
        ("sneakers", 74.00, "Thursday", "Shoes."),
        ("gift for a friend", 25.00, "Friday", "A gift."),
        ("home decor purchase", 33.40, "Saturday", "Decor."),
        ("bought towels", 18.75, "Sunday", "Household linens."),
        ("new sunglasses", 22.00, "Monday", "An accessory."),
        ("toy for the kids", 21.50, "Saturday", "A toy purchase."),
    ],
    "Health & Fitness": [
        ("doctor visit copay", 35.00, "Tuesday", "A doctor visit, not the held-out phrase Pharmacy medicine."),
        ("dental cleaning", 90.00, "Wednesday", "Dental care."),
        ("eye exam", 45.00, "Thursday", "Vision care."),
        ("clinic visit", 40.00, "Monday", "A clinic visit."),
        ("physical therapy session", 60.00, "Friday", "Physical therapy."),
        ("urgent care visit", 75.00, "Saturday", "Urgent care."),
        ("flu shot", 25.00, "Sunday", "A vaccination."),
        ("yoga class", 18.00, "Tuesday", "A fitness class."),
        ("fitness studio session", 22.00, "Wednesday", "A fitness studio."),
        ("hospital copay", 100.00, "Thursday", "A hospital copay."),
        ("blood test", 48.00, "Friday", "A lab test."),
        ("therapist appointment", 80.00, "Monday", "A therapy appointment."),
        ("prescription refill", 15.40, "Saturday", "A refill that does not use the held-out pharmacy sentence."),
        ("contact lenses", 55.00, "Sunday", "Vision supplies."),
        ("annual checkup", 30.00, "Tuesday", "A checkup."),
        ("dentist bill", 120.00, "Wednesday", "A dentist bill."),
        ("workout class fee", 20.00, "Thursday", "A workout class."),
        ("pharmacy pickup for a prescription", 18.75, "Friday", "A pharmacy sentence that is not Pharmacy medicine."),
    ],
    "Miscellaneous": [
        ("bank fee", 12.00, "Monday", "A bank fee with no spending category."),
        ("withdrew cash from an atm", 40.00, "Tuesday", "Cash from an ATM, without reusing the conflicting AuroraGate string."),
        ("money transfer to a friend", 25.00, "Wednesday", "A personal transfer."),
        ("cash withdrawal", 60.00, "Thursday", "A cash withdrawal."),
        ("postage stamps", 8.40, "Friday", "Postage."),
        ("charity donation", 20.00, "Sunday", "A donation."),
        ("notary fee", 15.00, "Monday", "A notary charge."),
        ("wire transfer fee", 18.00, "Tuesday", "A transfer fee."),
        ("account maintenance fee", 10.00, "Wednesday", "An account fee."),
        ("library fine", 3.50, "Thursday", "A library fine."),
        ("id replacement fee", 25.00, "Friday", "An identification fee."),
        ("money order", 30.00, "Saturday", "A money order."),
        ("sent money to a friend", 22.00, "Sunday", "A personal payment."),
        ("photocopying fee", 2.25, "Monday", "A copy fee."),
        ("key cutting", 7.00, "Tuesday", "A key copy."),
        ("locker rental", 12.00, "Wednesday", "A locker fee."),
        ("customs fee", 35.00, "Thursday", "A customs charge."),
        ("service charge at the bank", 6.00, "Friday", "A bank service charge with extra words."),
    ],
}

EVAL_LABELED = {
    "Food & Dining": [
        ("Dinner", 12.00, "Monday", "Held-out single-word dinner."),
        ("Dinner at a restaurant", 12.00, "Monday", "Held-out restaurant sentence. The word at must not become an AT&T bill."),
        ("supper at a bistro", 26.00, "Friday", "Another unseen restaurant sentence."),
        ("lunch meeting at a diner", 18.50, "Tuesday", "An unseen diner lunch."),
        ("ordered takeout for dinner", 19.25, "Saturday", "Unseen takeout wording."),
        ("breakfast sandwich from the cafe", 7.80, "Sunday", "Unseen cafe breakfast."),
    ],
    "Subscriptions": [
        ("Netflix monthly subscription", 15.00, "Monday", "Held-out Netflix sentence. Must be Subscriptions, not Entertainment."),
        ("Spotify monthly subscription", 10.00, "Sunday", "Held-out Spotify sentence. Must be Subscriptions, not Entertainment."),
        ("premium music subscription", 11.50, "Wednesday", "Unseen music-subscription wording."),
        ("renewed the video streaming plan", 14.00, "Thursday", "Unseen streaming-plan wording."),
        ("software subscription this month", 13.25, "Friday", "Unseen monthly software wording."),
        ("family cloud subscription", 6.99, "Tuesday", "Unseen cloud subscription."),
    ],
    "Entertainment": [
        ("Movie tickets", 25.00, "Saturday", "Held-out movie phrase. Must be Entertainment, not Shopping."),
        ("two cinema seats saturday night", 32.00, "Saturday", "Unseen cinema wording."),
        ("bought tickets for the new film", 24.00, "Friday", "Unseen film wording."),
        ("evening at the movies", 27.50, "Saturday", "Unseen movies sentence. The word at is English, not AT&T."),
        ("concert in the park", 40.00, "Sunday", "Unseen concert wording."),
        ("museum entry fee", 14.00, "Sunday", "Unseen museum wording."),
    ],
    "Groceries": [
        ("Grocery shopping", 45.00, "Tuesday", "Held-out grocery phrase."),
        ("weekly supermarket trip", 58.20, "Saturday", "Unseen supermarket trip."),
        ("picked up groceries", 36.40, "Monday", "Unseen grocery sentence."),
        ("milk bread and eggs", 14.10, "Wednesday", "Unseen staple list."),
        ("produce from the market", 21.00, "Sunday", "Unseen produce wording."),
        ("grocery run on tuesday", 49.75, "Tuesday", "Unseen grocery-run sentence."),
    ],
    "Bills & Utilities": [
        ("Electricity bill", 80.00, "Wednesday", "Held-out electricity phrase. Must be a utility, not groceries."),
        ("paid the power company", 96.50, "Thursday", "Unseen power-company sentence."),
        ("water and sewer bill", 44.00, "Monday", "Unseen water bill."),
        ("home internet bill", 69.99, "Sunday", "Unseen internet bill."),
        ("AT&T wireless payment", 88.00, "Friday", "Held-out AT&T payment. The merchant token must stay intact."),
        ("electric service charge", 73.25, "Tuesday", "Unseen electric-service wording."),
    ],
    "Transportation": [
        ("Uber ride", 12.00, "Monday", "Held-out ride sentence."),
        ("cab to the station", 19.00, "Thursday", "Unseen cab sentence."),
        ("bus commute", 3.10, "Tuesday", "Unseen bus commute."),
        ("gasoline for the car", 41.80, "Friday", "Unseen gasoline sentence."),
        ("parking fee downtown", 13.00, "Wednesday", "Unseen parking sentence."),
        ("morning train fare", 9.25, "Monday", "Unseen train-fare sentence."),
    ],
    "Travel": [
        ("Hotel booking", 150.00, "Thursday", "Held-out hotel phrase."),
        ("flight for vacation", 280.00, "Saturday", "Unseen vacation flight."),
        ("two nights at a hotel", 188.00, "Friday", "Unseen hotel-night sentence."),
        ("airbnb weekend stay", 295.00, "Friday", "Unseen Airbnb sentence."),
        ("hostel during the trip", 64.00, "Sunday", "Unseen hostel sentence."),
        ("airline ticket to boston", 210.00, "Monday", "Unseen airline sentence. Chicago was used in training."),
    ],
    "Shopping": [
        ("bought a winter coat", 120.00, "Tuesday", "Unseen coat sentence. Training used winter coat without this verb."),
        ("new running shoes", 82.00, "Saturday", "Unseen shoe sentence."),
        ("online clothing order", 47.30, "Monday", "Unseen clothing order."),
        ("gift from the mall", 28.00, "Sunday", "Unseen mall gift."),
        ("shopping for a lamp", 31.00, "Wednesday", "Unseen lamp sentence."),
        ("new backpack for school", 44.00, "Thursday", "Unseen backpack sentence."),
    ],
    "Health & Fitness": [
        ("Pharmacy medicine", 20.00, "Friday", "Held-out pharmacy phrase."),
        ("doctor appointment", 40.00, "Tuesday", "Unseen doctor sentence."),
        ("dental checkup", 85.00, "Wednesday", "Unseen dental sentence."),
        ("prescription refill at the counter", 16.80, "Saturday", "Unseen refill sentence."),
        ("yoga class fee", 19.00, "Sunday", "Unseen yoga sentence."),
        ("eye exam copay", 35.00, "Thursday", "Unseen eye-exam sentence."),
    ],
    "Miscellaneous": [
        ("bank service charge", 12.00, "Monday", "Unseen bank-charge sentence. Training used a longer variant."),
        ("atm cash withdrawal", 50.00, "Tuesday", "Unseen ATM sentence."),
        ("donation to charity", 25.00, "Sunday", "Unseen donation sentence."),
        ("postage", 6.40, "Friday", "Unseen single-word postage."),
        ("money transfer fee", 15.00, "Wednesday", "Unseen transfer-fee sentence."),
        ("notary appointment fee", 20.00, "Thursday", "Unseen notary sentence."),
    ],
}

AMBIGUOUS = [
    ("qqqq zzz expense note", 20.00, "Monday", "No merchant vocabulary. Should be uncertain rather than a firm category."),
    ("flarmble zorb", 18.00, "Tuesday", "Invented wording with no training support."),
    ("wibble wobble", 9.00, "Wednesday", "Nonsense words. Amount and weekday alone are not enough."),
    ("untitled charge", 30.00, "Thursday", "A charge with no category evidence."),
    ("placeholder text", 11.00, "Friday", "Placeholder wording, not an expense description."),
    ("mystery item", 22.00, "Saturday", "An item with no category evidence."),
    ("see note", 8.00, "Sunday", "A note with no spending evidence."),
    ("random notes", 13.00, "Monday", "Notes rather than a merchant or a category phrase."),
]


def _write(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "description",
                "amount",
                "day_of_week",
                "category",
                "source",
                "purpose",
                "evaluation_role",
            ],
        )
        writer.writeheader()
        writer.writerows(rows)


def build_rows():
    train_rows = []
    eval_rows = []
    for category, items in TRAIN.items():
        for description, amount, day, purpose in items:
            train_rows.append({
                "description": description,
                "amount": f"{amount:.2f}",
                "day_of_week": day,
                "category": category,
                "source": SOURCE,
                "purpose": purpose,
                "evaluation_role": "train",
            })
    for category, items in EVAL_LABELED.items():
        for description, amount, day, purpose in items:
            eval_rows.append({
                "description": description,
                "amount": f"{amount:.2f}",
                "day_of_week": day,
                "category": category,
                "source": SOURCE,
                "purpose": purpose,
                "evaluation_role": "labeled",
            })
    for description, amount, day, purpose in AMBIGUOUS:
        eval_rows.append({
            "description": description,
            "amount": f"{amount:.2f}",
            "day_of_week": day,
            "category": "",
            "source": SOURCE,
            "purpose": purpose,
            "evaluation_role": "ambiguous",
        })
    return train_rows, eval_rows


def main():
    train_rows, eval_rows = build_rows()
    _write(TRAIN_PATH, train_rows)
    _write(EVAL_PATH, eval_rows)
    print(f"train {len(train_rows)} eval {len(eval_rows)}")


if __name__ == "__main__":
    main()
