// Prospect photos for the Website Inquiry pipeline: 16 portraits cropped from
// one supplied group photo, kept in public/lead-avatars. A lead gets a photo
// that matches the likely gender of its first name, and always the same one
// (picked from its id). A name we cannot place gets any of the 16.

const MALE_FACES = [1, 6, 7, 11, 14, 15]
const FEMALE_FACES = [2, 3, 4, 5, 8, 9, 10, 12, 13, 16]
const ALL_FACES = [...MALE_FACES, ...FEMALE_FACES].sort((a, b) => a - b)

const MALE_NAMES = new Set(
  `liam noah ethan marcus daniel james john robert michael william david richard joseph thomas charles
  christopher matthew anthony mark donald steven paul andrew joshua kenneth kevin brian george timothy
  ronald edward jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin scott brandon
  benjamin samuel gregory alexander frank patrick raymond jack dennis jerry tyler aaron jose adam nathan
  henry douglas zachary peter kyle walter harold jeremy carl keith roger gerald christian terry sean
  arthur austin lawrence jesse dylan bryan joe jordan billy bruce albert willie gabriel logan alan juan
  wayne roy ralph randy eugene vincent russell elijah louis bobby philip johnny mason lucas oliver
  aiden jackson sebastian caleb owen luke isaac leo julian hudson grayson levi carter miles max omar
  ahmed ali hassan mohammed muhammad
  rahul amit rohit raj rajesh ramesh suresh mahesh dinesh ganesh naresh mukesh rakesh anil sunil vijay
  ajay sanjay manoj vikas vikram arjun aryan karan kunal nikhil varun vivek abhishek akash ankit ankur
  ashish deepak gaurav harsh himanshu manish mayank mohit nitin pankaj pradeep prakash prashant praveen
  rajat ravi rishabh sachin sahil sandeep saurabh shubham siddharth sumit tarun tushar uday yash yogesh
  aditya krishna anand arun ashok bharat chetan dev dhruv gopal hemant jatin kartik kishore lalit
  madhav naveen om parth punit pranav raghav ritesh rohan sameer shivam sourav tanmay utkarsh vinay
  vishal anmol kabir ishaan aarav vihaan reyansh ayaan atharv advait`.split(/\s+/).filter(Boolean),
)

const FEMALE_NAMES = new Set(
  `sophia olivia chloe maya hannah emma ava isabella mia amelia harper evelyn abigail emily elizabeth
  sofia avery ella scarlett grace victoria riley aria lily aubrey zoey penelope lillian addison layla
  natalie camila brooklyn audrey leah zoe stella hazel ellie paisley savannah anna claire skylar lucy
  mary patricia jennifer linda barbara susan jessica sarah karen nancy lisa betty margaret sandra
  ashley kimberly donna michelle dorothy carol amanda melissa deborah stephanie rebecca sharon laura
  cynthia kathleen amy angela shirley helen samantha katherine christine debra rachel carolyn janet
  catherine maria heather diane julie joyce julia kelly christina joan lauren judith megan cheryl
  andrea hailey madison alexis jacqueline kayla alice isla ruby nora eleanor violet aurora naomi
  fatima aisha zara sara
  priya pooja neha anjali divya kavya shreya sneha swati nisha ritu riya ria simran sonia sunita anita
  geeta gita meera mira radha rekha seema shweta komal kajal kiran payal preeti rani renu sapna
  shilpa shruti sonal tanvi tanya varsha vidya aarti aishwarya akanksha ananya ankita aparna bhavna
  deepa deepika diya isha jyoti khushi lakshmi madhuri manisha megha monika nandini pallavi poonam
  radhika rashmi sakshi sangeeta saanvi shalini shivani sushma tripti trisha usha vandana anushka
  aditi ishita kritika mansi muskan nidhi palak prachi roshni sanya tara vaishnavi`.split(/\s+/).filter(Boolean),
)

export type NameGender = 'male' | 'female' | 'unknown'

export function genderFromFirstName(firstName: string): NameGender {
  const name = firstName.trim().toLowerCase().split(/[\s-]+/)[0] ?? ''
  if (MALE_NAMES.has(name)) return 'male'
  if (FEMALE_NAMES.has(name)) return 'female'
  return 'unknown'
}

function hash(value: string): number {
  let h = 0
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) >>> 0
  return h
}

export function leadAvatarUrl(lead: { id: string; first_name: string }): string {
  const gender = genderFromFirstName(lead.first_name)
  const faces = gender === 'male' ? MALE_FACES : gender === 'female' ? FEMALE_FACES : ALL_FACES
  const face = faces[hash(lead.id) % faces.length]
  return `${import.meta.env.BASE_URL}lead-avatars/face-${String(face).padStart(2, '0')}.jpg`
}
