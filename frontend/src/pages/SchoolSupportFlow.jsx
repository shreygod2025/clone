import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Package, UserX, Monitor, CreditCard, ExternalLink, Camera, Check } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { toast } from 'sonner';
import fetchClient from '@/utils/fetchClient';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const SHOP_URL = 'https://oll.co/shop';
const LMS_URL = 'https://lms.oll.co';

const SchoolSupportFlow = ({ onBack }) => {
  const [step, setStep] = useState('category'); // category, subcategory, form, success
  const [category, setCategory] = useState('');
  const [subCategory, setSubCategory] = useState('');
  const [subSubCategory, setSubSubCategory] = useState('');
  const [formData, setFormData] = useState({
    school_name: '',
    class_division: '',
    contact_name: '',
    phone: '',
    email: '',
    details: '',
    reason: '',
  });
  const [submitting, setSubmitting] = useState(false);

  const categories = [
    { id: 'kit', label: 'Kit Related', icon: Package, description: 'Missing, lost, or damaged components' },
    { id: 'teacher', label: 'Teacher Related', icon: UserX, description: 'Complaints or feedback about teacher' },
    { id: 'lms', label: 'LMS Related', icon: Monitor, description: 'Login issues or LMS access' },
    { id: 'payment', label: 'Payment Related', icon: CreditCard, description: 'Invoice or refund requests' },
  ];

  const kitSubCategories = [
    { id: 'missing', label: 'Missing Components / Kit', description: 'Parts missing from your kit' },
    { id: 'damaged', label: 'Damaged Components', description: 'Kit parts that are damaged' },
  ];

  const missingOptions = [
    { id: 'lost_by_me', label: 'Lost by me', action: 'shop' },
    { id: 'lost_on_delivery', label: 'Lost when I received it', action: 'form', note: '(within 1 week of delivery)' },
  ];

  const damagedOptions = [
    { id: 'damaged_by_me', label: 'Damaged by me', action: 'shop' },
    { id: 'damaged_on_delivery', label: 'Was damaged when I received it', action: 'form', note: '(within 1 week of delivery)' },
  ];

  const lmsSubCategories = [
    { id: 'dont_know_credentials', label: "Don't know username / password", action: 'form' },
    { id: 'forgot_password', label: 'Forgot / change password', action: 'form' },
    { id: 'forgot_username', label: 'Forgot username', action: 'form' },
    { id: 'lms_bug', label: 'Facing a bug', action: 'form' },
    { id: 'lms_link', label: 'Need link to LMS', action: 'link' },
  ];

  const paymentSubCategories = [
    { id: 'invoice', label: 'Want Invoice', action: 'form' },
    { id: 'refund', label: 'Want Refund', action: 'form' },
  ];

  const handleBack = () => {
    if (step === 'success') {
      onBack();
    } else if (step === 'form') {
      if (subSubCategory) {
        setSubSubCategory('');
        setStep('subcategory');
      } else if (subCategory) {
        setSubCategory('');
        setStep('subcategory');
      } else {
        setCategory('');
        setStep('category');
      }
    } else if (step === 'subcategory') {
      if (subCategory && (category === 'kit')) {
        setSubCategory('');
      } else {
        setCategory('');
        setStep('category');
      }
    } else {
      onBack();
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.school_name || !formData.class_division || !formData.phone) {
      toast.error('Please fill all required fields');
      return;
    }
    setSubmitting(true);
    try {
      await fetchClient.post(`${API}/support/school-query`, {
        category,
        sub_category: subCategory,
        sub_sub_category: subSubCategory,
        ...formData,
      });
      setStep('success');
      toast.success('Query submitted successfully!');
    } catch (error) {
      toast.error('Failed to submit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderCategorySelection = () => (
    <div className="space-y-3">
      <h2 className="text-xl font-bold text-[#1E3A5F] mb-4">Questions related to:</h2>
      <p className="text-slate-500 text-sm mb-6">Ongoing classes in school</p>
      {categories.map(cat => (
        <div
          key={cat.id}
          className="selection-card p-4 cursor-pointer"
          onClick={() => {
            setCategory(cat.id);
            setStep('subcategory');
          }}
          data-testid={`category-${cat.id}`}
        >
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#1E3A5F]/10 flex items-center justify-center">
              <cat.icon className="w-6 h-6 text-[#1E3A5F]" />
            </div>
            <div>
              <h3 className="font-semibold text-[#1E3A5F]">{cat.label}</h3>
              <p className="text-sm text-slate-500">{cat.description}</p>
            </div>
          </div>
        </div>
      ))}
    </div>
  );

  const renderSubCategory = () => {
    if (category === 'kit') {
      if (!subCategory) {
        return (
          <div className="space-y-3">
            <h2 className="text-xl font-bold text-[#1E3A5F] mb-4">Kit Issue Type</h2>
            {kitSubCategories.map(sub => (
              <div
                key={sub.id}
                className="selection-card p-4 cursor-pointer"
                onClick={() => setSubCategory(sub.id)}
                data-testid={`kit-${sub.id}`}
              >
                <h3 className="font-semibold text-[#1E3A5F]">{sub.label}</h3>
                <p className="text-sm text-slate-500">{sub.description}</p>
              </div>
            ))}
          </div>
        );
      }

      const options = subCategory === 'missing' ? missingOptions : damagedOptions;
      return (
        <div className="space-y-3">
          <h2 className="text-xl font-bold text-[#1E3A5F] mb-4">
            {subCategory === 'missing' ? 'Missing Components' : 'Damaged Components'}
          </h2>
          {options.map(opt => (
            <div
              key={opt.id}
              className="selection-card p-4 cursor-pointer"
              onClick={() => {
                if (opt.action === 'shop') {
                  window.open(SHOP_URL, '_blank');
                } else {
                  setSubSubCategory(opt.id);
                  setStep('form');
                }
              }}
              data-testid={`option-${opt.id}`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-semibold text-[#1E3A5F]">{opt.label}</h3>
                  {opt.note && <p className="text-xs text-slate-500">{opt.note}</p>}
                </div>
                {opt.action === 'shop' && (
                  <ExternalLink className="w-5 h-5 text-[#D63031]" />
                )}
              </div>
            </div>
          ))}
          <div className="mt-4 p-3 bg-blue-50 rounded-xl">
            <p className="text-sm text-blue-700">
              <strong>Need replacement parts?</strong>{' '}
              <a href={SHOP_URL} target="_blank" rel="noopener noreferrer" className="underline">
                Visit our shop →
              </a>
            </p>
          </div>
        </div>
      );
    }

    if (category === 'teacher') {
      return (
        <div className="space-y-3">
          <h2 className="text-xl font-bold text-[#1E3A5F] mb-4">Teacher Related</h2>
          <div
            className="selection-card p-4 cursor-pointer"
            onClick={() => {
              setSubCategory('complaint');
              setStep('form');
            }}
            data-testid="teacher-complaint"
          >
            <h3 className="font-semibold text-[#1E3A5F]">Complaint Against Teacher</h3>
            <p className="text-sm text-slate-500">Share your concerns or feedback</p>
          </div>
        </div>
      );
    }

    if (category === 'lms') {
      return (
        <div className="space-y-3">
          <h2 className="text-xl font-bold text-[#1E3A5F] mb-4">LMS Related</h2>
          {lmsSubCategories.map(sub => (
            <div
              key={sub.id}
              className="selection-card p-4 cursor-pointer"
              onClick={() => {
                if (sub.action === 'link') {
                  window.open(LMS_URL, '_blank');
                } else {
                  setSubCategory(sub.id);
                  setStep('form');
                }
              }}
              data-testid={`lms-${sub.id}`}
            >
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-[#1E3A5F]">{sub.label}</h3>
                {sub.action === 'link' && (
                  <ExternalLink className="w-5 h-5 text-[#D63031]" />
                )}
              </div>
            </div>
          ))}
          <div className="mt-4 p-3 bg-blue-50 rounded-xl">
            <p className="text-sm text-blue-700">
              <strong>LMS Link:</strong>{' '}
              <a href={LMS_URL} target="_blank" rel="noopener noreferrer" className="underline">
                {LMS_URL}
              </a>
            </p>
          </div>
        </div>
      );
    }

    if (category === 'payment') {
      return (
        <div className="space-y-3">
          <h2 className="text-xl font-bold text-[#1E3A5F] mb-4">Payment Related</h2>
          {paymentSubCategories.map(sub => (
            <div
              key={sub.id}
              className="selection-card p-4 cursor-pointer"
              onClick={() => {
                setSubCategory(sub.id);
                setStep('form');
              }}
              data-testid={`payment-${sub.id}`}
            >
              <h3 className="font-semibold text-[#1E3A5F]">{sub.label}</h3>
            </div>
          ))}
        </div>
      );
    }

    return null;
  };

  const renderForm = () => {
    const needsProof = subSubCategory === 'damaged_on_delivery';
    const needsReason = subCategory === 'refund';
    const isPasswordReset = ['dont_know_credentials', 'forgot_password', 'forgot_username'].includes(subCategory);

    return (
      <form onSubmit={handleSubmit} className="space-y-4">
        <h2 className="text-xl font-bold text-[#1E3A5F] mb-4">Enter Details</h2>
        
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">School Name *</label>
          <Input
            placeholder="Enter school name"
            value={formData.school_name}
            onChange={(e) => setFormData({...formData, school_name: e.target.value})}
            data-testid="school-name"
          />
        </div>
        
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">Class & Division *</label>
          <Input
            placeholder="e.g., 8th A"
            value={formData.class_division}
            onChange={(e) => setFormData({...formData, class_division: e.target.value})}
            data-testid="class-division"
          />
        </div>
        
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">Contact Name *</label>
          <Input
            placeholder="Student / Parent name"
            value={formData.contact_name}
            onChange={(e) => setFormData({...formData, contact_name: e.target.value})}
            data-testid="contact-name"
          />
        </div>
        
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">Phone Number *</label>
          <Input
            placeholder="WhatsApp number"
            value={formData.phone}
            onChange={(e) => setFormData({...formData, phone: e.target.value})}
            data-testid="phone"
          />
        </div>
        
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">Email (Optional)</label>
          <Input
            type="email"
            placeholder="Email address"
            value={formData.email}
            onChange={(e) => setFormData({...formData, email: e.target.value})}
            data-testid="email"
          />
        </div>

        {needsReason && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Reason for Refund *</label>
            <Textarea
              placeholder="Please explain your reason for requesting a refund"
              value={formData.reason}
              onChange={(e) => setFormData({...formData, reason: e.target.value})}
              className="min-h-[100px]"
              data-testid="reason"
            />
          </div>
        )}

        {(category === 'teacher' || (category === 'kit' && subSubCategory)) && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">
              {category === 'teacher' ? 'Details of your concern *' : 'Additional details (optional)'}
            </label>
            <Textarea
              placeholder={category === 'teacher' ? 'Please describe the issue...' : 'Describe the issue...'}
              value={formData.details}
              onChange={(e) => setFormData({...formData, details: e.target.value})}
              className="min-h-[100px]"
              data-testid="details"
            />
          </div>
        )}

        {needsProof && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl">
            <div className="flex items-start gap-3">
              <Camera className="w-5 h-5 text-amber-600 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-amber-800">Photo/Video Proof Required</p>
                <p className="text-xs text-amber-700 mt-1">
                  Please send a photo or video of the damaged component to our WhatsApp after submitting this form.
                </p>
              </div>
            </div>
          </div>
        )}

        {isPasswordReset && (
          <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl">
            <p className="text-sm text-blue-700">
              We will send your updated username and password to your WhatsApp number.
            </p>
          </div>
        )}

        {subCategory === 'invoice' && (
          <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl">
            <p className="text-sm text-blue-700">
              We will send the invoice to your WhatsApp/Email.
            </p>
          </div>
        )}

        {subCategory === 'refund' && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl">
            <p className="text-sm text-amber-700">
              Our team will contact you regarding your refund request.
            </p>
          </div>
        )}

        <Button 
          type="submit" 
          disabled={submitting} 
          className="w-full bg-[#D63031] hover:bg-[#b52828]"
          data-testid="submit-btn"
        >
          {submitting ? 'Submitting...' : 'Submit Query'}
        </Button>
      </form>
    );
  };

  const renderSuccess = () => (
    <div className="text-center py-8">
      <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-4">
        <Check className="w-8 h-8 text-green-600" />
      </div>
      <h2 className="text-2xl font-bold text-[#1E3A5F] mb-2">Query Submitted!</h2>
      <p className="text-slate-600 mb-6">
        {['dont_know_credentials', 'forgot_password', 'forgot_username'].includes(subCategory)
          ? 'We will send your login details to your WhatsApp shortly.'
          : subCategory === 'invoice'
          ? 'We will send the invoice to your contact details.'
          : 'Our team will get back to you within 24-48 hours.'}
      </p>
      <Button onClick={onBack} className="bg-[#1E3A5F] hover:bg-[#2C5282]">
        Back to Home
      </Button>
    </div>
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex flex-col">
      <header className="fixed top-0 left-0 right-0 z-50 bg-white/80 backdrop-blur-lg border-b border-slate-200/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link to="/" className="flex items-center gap-2">
              <img 
                src="https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png" 
                alt="OLL" 
                className="h-8"
              />
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 pt-24 pb-8 px-4">
        <div className="max-w-lg mx-auto">
          {step !== 'success' && (
            <button 
              onClick={handleBack}
              className="flex items-center gap-2 text-slate-600 hover:text-[#1E3A5F] mb-6"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
          )}

          <div className="glass-card rounded-2xl p-6">
            {step === 'category' && renderCategorySelection()}
            {step === 'subcategory' && renderSubCategory()}
            {step === 'form' && renderForm()}
            {step === 'success' && renderSuccess()}
          </div>
        </div>
      </main>

      <footer className="bg-[#1E3A5F] mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="py-4 flex justify-center gap-6 text-sm text-white/80">
            <Link to="/about" className="hover:text-white">About OLL</Link>
            <Link to="/centers" className="hover:text-white">Our Centers</Link>
            <Link to="/faq" className="hover:text-white">FAQs</Link>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default SchoolSupportFlow;
